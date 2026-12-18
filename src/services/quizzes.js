const { getSupabaseAdmin } = require('../config/supabase');
const { sanitizePlainText, sanitizeRichHtml } = require('../utils/sanitize');
const { ensureUniqueSlug } = require('../utils/slug');
const { logActivity } = require('./settings');
const cache = require('../utils/cache');

async function listQuizzes({
  q = '',
  program_id = '',
  status = 'published',
  page = 1,
  limit = 12,
  includeCounts = false,
} = {}) {
  const admin = getSupabaseAdmin();
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 12));
  const from = (safePage - 1) * safeLimit;
  const to = from + safeLimit - 1;

  let query = admin
    .from('quizzes')
    .select('*, program:programs(id, name, slug)', { count: 'exact' });

  if (status && status !== 'all') {
    query = query.eq('status', status);
  } else if (!status) {
    query = query.neq('status', 'trash');
  }

  if (program_id) {
    query = query.eq('program_id', program_id);
  }
  if (q && q.trim()) {
    const term = q.trim().replace(/[,%()]/g, ' ');
    query = query.or(`title.ilike.%${term}%,course_code.ilike.%${term}%,description.ilike.%${term}%`);
  }

  query = query.order('created_at', { ascending: false }).range(from, to);
  const { data, error, count } = await query;
  if (error) throw error;

  // Attach question counts efficiently
  const quizzes = data || [];
  if (quizzes.length > 0) {
    const quizIds = quizzes.map((qz) => qz.id);
    const { data: qRows } = await admin
      .from('questions')
      .select('quiz_id')
      .in('quiz_id', quizIds);
    const countMap = {};
    for (const r of qRows || []) {
      countMap[r.quiz_id] = (countMap[r.quiz_id] || 0) + 1;
    }
    for (const qz of quizzes) {
      qz.question_count = countMap[qz.id] || 0;
    }
  }

  const result = {
    items: quizzes,
    total: count || 0,
    page: safePage,
    limit: safeLimit,
    totalPages: Math.max(1, Math.ceil((count || 0) / safeLimit)),
  };

  if (includeCounts) {
    const counts = { all: 0, published: 0, draft: 0, trash: 0 };
    await Promise.all(
      ['published', 'draft', 'trash'].map(async (st) => {
        const { count: c } = await admin.from('quizzes').select('id', { count: 'exact', head: true }).eq('status', st);
        counts[st] = c || 0;
      })
    );
    counts.all = counts.published + counts.draft;
    result.statusCounts = counts;
  }

  return result;
}

async function getQuizBySlug(slug, includeUnpublished = false) {
  const admin = getSupabaseAdmin();
  let query = admin
    .from('quizzes')
    .select('*, program:programs(id, name, slug)')
    .eq('slug', slug);
  if (!includeUnpublished) query = query.eq('status', 'published');
  const { data, error } = await query.maybeSingle();
  if (error) throw error;
  return data;
}

async function getQuizById(id) {
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from('quizzes')
    .select('*, program:programs(id, name, slug)')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return data;
}

/**
 * NEVER selects 'correct' or 'explanation'. Safe for browser rendering before submission.
 */
async function getQuestionsForAttempt(quizId) {
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from('questions')
    .select('id, quiz_id, question, option_a, option_b, option_c, option_d, sort_order')
    .eq('quiz_id', quizId)
    .order('sort_order', { ascending: true });
  if (error) throw error;
  return data || [];
}

async function getQuestionsForAdmin(quizId) {
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from('questions')
    .select('*')
    .eq('quiz_id', quizId)
    .order('sort_order', { ascending: true });
  if (error) throw error;
  return data || [];
}

async function gradeAndSaveAttempt({ quizId, answersMap = {}, timeTakenSec = 0, userId = null }) {
  const admin = getSupabaseAdmin();
  const quiz = await getQuizById(quizId);
  if (!quiz || quiz.status !== 'published') {
    const err = new Error('Quiz not found or unavailable.');
    err.status = 404;
    throw err;
  }

  const questions = await getQuestionsForAdmin(quizId);
  if (!questions || questions.length === 0) {
    const err = new Error('This quiz has no questions yet.');
    err.status = 400;
    throw err;
  }

  let score = 0;
  const review = questions.map((q) => {
    const rawSelected = answersMap[q.id];
    const selected = rawSelected ? String(rawSelected).toLowerCase().trim() : '';
    const isCorrect = selected === q.correct;
    if (isCorrect) score += 1;

    return {
      question_id: q.id,
      question: q.question,
      options: {
        a: q.option_a,
        b: q.option_b,
        c: q.option_c || '',
        d: q.option_d || '',
      },
      selected,
      correct: q.correct,
      is_correct: isCorrect,
      explanation: q.explanation || '',
    };
  });

  const total = questions.length;
  const percentage = Number(((score / total) * 100).toFixed(2));
  const passed = percentage >= Number(quiz.pass_percent || 50);

  let attemptId = null;
  let saved = false;

  // Logged-in users get attempt history saved; guests can attempt without persistence
  if (userId) {
    const { data: attemptRow, error } = await admin
      .from('attempts')
      .insert({
        quiz_id: quizId,
        user_id: userId,
        score,
        total,
        percentage,
        passed,
        answers: answersMap,
        time_taken_sec: Math.max(0, Number(timeTakenSec) || 0),
      })
      .select('id')
      .single();
    if (error) throw error;
    attemptId = attemptRow.id;
    saved = true;
  }

  return {
    attemptId,
    quiz: {
      id: quiz.id,
      title: quiz.title,
      slug: quiz.slug,
      course_code: quiz.course_code,
      pass_percent: quiz.pass_percent || 50,
    },
    score,
    total,
    percentage,
    passed,
    saved,
    review,
  };
}

async function getLeaderboard(quizId, limit = 10) {
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from('attempts')
    .select('id, user_id, score, total, percentage, time_taken_sec, created_at, profile:profiles(full_name, avatar_url)')
    .eq('quiz_id', quizId)
    .not('user_id', 'is', null)
    .order('score', { ascending: false })
    .order('time_taken_sec', { ascending: true })
    .order('created_at', { ascending: true })
    .limit(limit);
  if (error) return [];
  return data || [];
}

async function getUserAttempts(userId) {
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from('attempts')
    .select('id, quiz_id, score, total, percentage, passed, time_taken_sec, created_at, quiz:quizzes(id, title, slug, course_code)')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) return [];
  return data || [];
}

async function createQuiz(payload, userId = null) {
  const admin = getSupabaseAdmin();
  const title = sanitizePlainText(payload.title);
  const slug = await ensureUniqueSlug(admin, 'quizzes', payload.slug || title, null);

  const row = {
    title,
    slug,
    course_code: sanitizePlainText(payload.course_code || '').toUpperCase(),
    program_id: payload.program_id || null,
    description: sanitizeRichHtml(payload.description || ''),
    time_limit_min: Math.max(0, Number(payload.time_limit_min) || 0),
    pass_percent: Math.min(100, Math.max(1, Number(payload.pass_percent) || 50)),
    status: ['draft', 'published', 'trash'].includes(payload.status) ? payload.status : 'published',
    author_id: userId,
  };

  const { data, error } = await admin.from('quizzes').insert(row).select('*').single();
  if (error) throw error;

  if (Array.isArray(payload.questions) && payload.questions.length > 0) {
    await saveQuizQuestions(data.id, payload.questions, userId);
  }

  cache.del('sitemap:xml');
  await logActivity({ userId, action: 'create', entity: 'quiz', entityId: data.id, details: { title: data.title } });
  return data;
}

async function updateQuiz(id, payload, userId = null) {
  const admin = getSupabaseAdmin();
  const existing = await getQuizById(id);
  if (!existing) {
    const err = new Error('Quiz not found');
    err.status = 404;
    throw err;
  }

  const title = payload.title !== undefined ? sanitizePlainText(payload.title) : existing.title;
  const slug = await ensureUniqueSlug(admin, 'quizzes', payload.slug || title, id);

  const updates = {
    title,
    slug,
    course_code: payload.course_code !== undefined ? sanitizePlainText(payload.course_code).toUpperCase() : existing.course_code,
    program_id: payload.program_id !== undefined ? (payload.program_id || null) : existing.program_id,
    description: payload.description !== undefined ? sanitizeRichHtml(payload.description) : existing.description,
    time_limit_min: payload.time_limit_min !== undefined ? Math.max(0, Number(payload.time_limit_min) || 0) : existing.time_limit_min,
    pass_percent: payload.pass_percent !== undefined ? Math.min(100, Math.max(1, Number(payload.pass_percent) || 50)) : existing.pass_percent,
    status: payload.status && ['draft', 'published', 'trash'].includes(payload.status) ? payload.status : existing.status,
  };

  const { data, error } = await admin.from('quizzes').update(updates).eq('id', id).select('*').single();
  if (error) throw error;

  if (Array.isArray(payload.questions)) {
    await saveQuizQuestions(id, payload.questions, userId);
  }

  cache.del('sitemap:xml');
  await logActivity({ userId, action: 'update', entity: 'quiz', entityId: id, details: { title: data.title } });
  return data;
}

function validateQuestions(questions) {
  questions.forEach((q, index) => {
    const key = String(q?.correct || '').toLowerCase();
    if (!/^[abcd]$/.test(key) || ![q.question, q.option_a, q.option_b, q['option_' + key]].every(sanitizePlainText)) {
      throw new Error('Question ' + (index + 1) + ' needs text, options A and B, and a filled correct option.');
    }
  });
}

async function saveQuizQuestions(quizId, questionsList, userId = null) {
  const admin = getSupabaseAdmin();
  validateQuestions(questionsList);

  const validRows = (questionsList || [])
    .map((q, idx) => ({
      quiz_id: quizId,
      question: sanitizePlainText(q.question || ''),
      option_a: sanitizePlainText(q.option_a || ''),
      option_b: sanitizePlainText(q.option_b || ''),
      option_c: sanitizePlainText(q.option_c || ''),
      option_d: sanitizePlainText(q.option_d || ''),
      correct: ['a', 'b', 'c', 'd'].includes(String(q.correct || '').toLowerCase())
        ? String(q.correct).toLowerCase()
        : 'a',
      explanation: sanitizePlainText(q.explanation || ''),
      sort_order: Number.isFinite(Number(q.sort_order)) ? Number(q.sort_order) : idx,
    }))
    .filter((q) => q.question && q.option_a && q.option_b);

  // Only retire the previous set once its replacement has been stored.
  const { data: previous, error: readError } = await admin.from('questions').select('id').eq('quiz_id', quizId);
  if (readError) throw readError;
  if (validRows.length > 0) {
    const { error } = await admin.from('questions').insert(validRows);
    if (error) throw error;
  }
  if (previous.length) {
    const { error } = await admin.from('questions').delete().eq('quiz_id', quizId).in('id', previous.map(row => row.id));
    if (error) throw error;
  }

  await logActivity({ userId, action: 'save_questions', entity: 'quiz', entityId: quizId, details: { count: validRows.length } });
  return validRows.length;
}

async function bulkUpdateQuizzes(ids, action, userId = null) {
  if (!Array.isArray(ids) || ids.length === 0) return { affected: 0 };
  const admin = getSupabaseAdmin();
  if (action === 'delete') {
    const { error } = await admin.from('quizzes').delete().in('id', ids);
    if (error) throw error;
  } else if (['published', 'draft', 'trash'].includes(action)) {
    const { error } = await admin.from('quizzes').update({ status: action }).in('id', ids);
    if (error) throw error;
  }
  cache.del('sitemap:xml');
  await logActivity({ userId, action: `bulk_${action}`, entity: 'quiz', entityId: ids.join(',') });
  return { affected: ids.length };
}

async function getQuizStats(quizId) {
  const admin = getSupabaseAdmin();
  const { data } = await admin
    .from('attempts')
    .select('id, score, total, percentage, passed, time_taken_sec, created_at, profile:profiles(full_name, email)')
    .eq('quiz_id', quizId)
    .order('created_at', { ascending: false })
    .limit(100);
  const rows = data || [];
  const count = rows.length;
  const avgPercent = count > 0 ? Number((rows.reduce((s, r) => s + Number(r.percentage || 0), 0) / count).toFixed(1)) : 0;
  const passCount = rows.filter((r) => r.passed).length;
  return {
    attempts: rows,
    totalAttempts: count,
    avgPercent,
    passRate: count > 0 ? Math.round((passCount / count) * 100) : 0,
  };
}

/**
 * Checks a single question server-side for Flashcard study mode (never leaks answers upfront).
 */
async function checkSingleQuestion({ quizId, questionId, selected = '' }) {
  const admin = getSupabaseAdmin();
  const { data: q, error } = await admin
    .from('questions')
    .select('id, quiz_id, correct, explanation, option_a, option_b, option_c, option_d')
    .eq('id', questionId)
    .eq('quiz_id', quizId)
    .maybeSingle();
  if (error || !q) {
    const err = new Error('Question not found.');
    err.status = 404;
    throw err;
  }
  const cleanSel = String(selected || '').toLowerCase().trim();
  return {
    question_id: q.id,
    selected: cleanSel,
    correct: q.correct,
    correct_text: q[`option_${q.correct}`] || '',
    is_correct: cleanSel === q.correct,
    explanation: q.explanation || '',
  };
}

module.exports = {
  validateQuestions,
  listQuizzes,
  getQuizBySlug,
  getQuizById,
  getQuestionsForAttempt,
  getQuestionsForAdmin,
  gradeAndSaveAttempt,
  checkSingleQuestion,
  getLeaderboard,
  getUserAttempts,
  createQuiz,
  updateQuiz,
  saveQuizQuestions,
  bulkUpdateQuizzes,
  getQuizStats,
};

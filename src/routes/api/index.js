const express = require('express');
const multer = require('multer');
const { z } = require('zod');
const { env, isSupabaseConfigured } = require('../../config/env');
const { MAX_UPLOAD_BYTES } = require('../../config/constants');
const { getSupabaseAnon, getSupabaseAdmin } = require('../../config/supabase');
const { verifyCsrf } = require('../../middleware/csrf');
const { authLimiter, formSubmitLimiter } = require('../../middleware/rateLimit');
const { requireAuth, setAuthCookies, clearAuthCookies } = require('../../middleware/auth');
const { requireStaff } = require('../../middleware/roles');
const resourceService = require('../../services/resources');
const quizService = require('../../services/quizzes');
const postService = require('../../services/posts');
const commentService = require('../../services/comments');
const mediaService = require('../../services/media');
const settingsService = require('../../services/settings');
const upgradesService = require('../../services/upgrades');
const { sanitizePlainText } = require('../../utils/sanitize');
const { sendMailSafe } = require('../../utils/mailer');

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES },
});

function ok(res, data, status = 200) {
  return res.status(status).json({ ok: true, data, error: null });
}

function fail(res, error, status = 400) {
  return res.status(status).json({ ok: false, data: null, error });
}

// Health & CSRF
router.get('/health', (req, res) => {
  return ok(res, {
    status: 'ok',
    supabaseConfigured: isSupabaseConfigured(),
    timestamp: new Date().toISOString(),
  });
});

router.get('/csrf-token', (req, res) => {
  return ok(res, { csrfToken: req.csrfTokenValue });
});

router.get('/settings', async (req, res, next) => {
  try {
    const settings = await settingsService.getAllSettings();
    return ok(res, {
      general: settings.general,
      reading: settings.reading,
      discussion: settings.discussion,
      appearance: settings.appearance,
      seo: settings.seo,
    });
  } catch (err) {
    next(err);
  }
});

// Resources API
router.get('/resources', async (req, res, next) => {
  try {
    const data = await resourceService.listResources({
      category: req.query.category || '',
      program_id: req.query.program_id || '',
      course_code: req.query.course_code || req.query.code || '',
      semester: req.query.semester || '',
      format: req.query.format || '',
      medium: req.query.medium || '',
      q: req.query.q || '',
      sort: req.query.sort || 'newest',
      status: 'published',
      page: req.query.page || 1,
      limit: Math.min(50, Number(req.query.limit) || 12),
    });
    return ok(res, data);
  } catch (err) {
    next(err);
  }
});

router.get('/resources/:slug', async (req, res, next) => {
  try {
    const item = await resourceService.getResourceBySlug(req.params.slug);
    if (!item) return fail(res, 'Resource not found.', 404);
    return ok(res, item);
  } catch (err) {
    next(err);
  }
});

router.post('/resources/:id/download', verifyCsrf, async (req, res, next) => {
  try {
    const item = await resourceService.getResourceById(req.params.id);
    if (!item || item.status !== 'published') {
      return fail(res, 'Resource not found.', 404);
    }
    const downloads = await resourceService.incrementDownload(item.id);
    return ok(res, {
      id: item.id,
      downloads,
      downloadUrl: item.file_url || item.video_url || '',
    });
  } catch (err) {
    next(err);
  }
});

// Quizzes API
router.get('/quizzes', async (req, res, next) => {
  try {
    const data = await quizService.listQuizzes({
      q: req.query.q || '',
      program_id: req.query.program_id || '',
      status: 'published',
      page: req.query.page || 1,
      limit: Math.min(50, Number(req.query.limit) || 12),
    });
    return ok(res, data);
  } catch (err) {
    next(err);
  }
});

router.get('/quizzes/:slug', async (req, res, next) => {
  try {
    const quiz = await quizService.getQuizBySlug(req.params.slug);
    if (!quiz) return fail(res, 'Quiz not found.', 404);
    const questions = await quizService.getQuestionsForAttempt(quiz.id);
    return ok(res, { quiz, questions });
  } catch (err) {
    next(err);
  }
});

const quizSubmitSchema = z.object({
  answers: z.record(z.string(), z.enum(['a', 'b', 'c', 'd', ''])).default({}),
  time_taken_sec: z.coerce.number().int().min(0).max(86400).optional().default(0),
});

router.post('/quizzes/:id/submit', formSubmitLimiter, verifyCsrf, async (req, res, next) => {
  try {
    const parsed = quizSubmitSchema.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 'Invalid quiz submission payload.', 400);
    }
    const result = await quizService.gradeAndSaveAttempt({
      quizId: req.params.id,
      answersMap: parsed.data.answers,
      timeTakenSec: parsed.data.time_taken_sec,
      userId: req.user?.id || null,
    });
    return ok(res, result);
  } catch (err) {
    next(err);
  }
});

router.get('/quizzes/:id/leaderboard', async (req, res, next) => {
  try {
    const rows = await quizService.getLeaderboard(req.params.id, 10);
    return ok(res, rows);
  } catch (err) {
    next(err);
  }
});

// Flashcard single-question server check (never leaks answers upfront)
router.post('/quizzes/:id/check-question', formSubmitLimiter, verifyCsrf, async (req, res, next) => {
  try {
    const questionId = String(req.body.question_id || '').trim();
    const selected = String(req.body.selected || '').trim();
    if (!questionId) return fail(res, 'question_id is required.', 400);
    const result = await quizService.checkSingleQuestion({
      quizId: req.params.id,
      questionId,
      selected,
    });
    return ok(res, result);
  } catch (err) {
    next(err);
  }
});

// Live Autocomplete Search
router.get('/autocomplete', async (req, res, next) => {
  try {
    const data = await upgradesService.autocompleteSearch(req.query.q || '');
    return ok(res, data);
  } catch (err) {
    next(err);
  }
});

// Bookmarks / My Study Folder
router.post('/bookmarks/toggle', requireAuth, verifyCsrf, async (req, res, next) => {
  try {
    const itemType = req.body.item_type === 'quiz' ? 'quiz' : 'resource';
    const itemId = String(req.body.item_id || '').trim();
    if (!itemId) return fail(res, 'item_id is required.', 400);
    const result = await upgradesService.toggleBookmark({
      userId: req.user.id,
      itemType,
      itemId,
    });
    return ok(res, result);
  } catch (err) {
    next(err);
  }
});

router.post('/bookmarks/:id/progress', requireAuth, verifyCsrf, async (req, res, next) => {
  try {
    const result = await upgradesService.updateBookmarkProgress({
      userId: req.user.id,
      bookmarkId: req.params.id,
      progressStatus: req.body.progress_status,
    });
    return ok(res, result);
  } catch (err) {
    next(err);
  }
});

// Resource Requests & Upvotes
router.get('/requests', async (req, res, next) => {
  try {
    const data = await upgradesService.listRequests({
      status: req.query.status || 'all',
      q: req.query.q || '',
      page: req.query.page || 1,
    });
    return ok(res, data);
  } catch (err) {
    next(err);
  }
});

const requestSchema = z.object({
  course_code: z.string().trim().min(2).max(30),
  title: z.string().trim().min(3).max(180),
  category: z.string().trim().min(2).max(60).default('solved-assignments'),
  program_id: z.string().optional().default(''),
  notes: z.string().trim().max(500).optional().default(''),
  _website: z.string().optional(),
});

router.post('/requests', formSubmitLimiter, verifyCsrf, async (req, res, next) => {
  try {
    if (req.body._website) return fail(res, 'Spam detected.', 400);
    const parsed = requestSchema.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, parsed.error.issues[0]?.message || 'Invalid request details.', 400);
    }
    const created = await upgradesService.createRequest({
      ...parsed.data,
      program_id: parsed.data.program_id || null,
      userId: req.user?.id || null,
    });
    return ok(res, created, 201);
  } catch (err) {
    next(err);
  }
});

router.post('/requests/:id/upvote', formSubmitLimiter, verifyCsrf, async (req, res, next) => {
  try {
    const voterKey = req.user?.id ? `u:${req.user.id}` : `ip:${req.ip || 'anon'}`;
    const upvotes = await upgradesService.upvoteRequest(req.params.id, voterKey);
    return ok(res, { id: req.params.id, upvotes });
  } catch (err) {
    next(err);
  }
});

router.get('/announcements', async (req, res, next) => {
  try {
    const items = await upgradesService.listActiveAnnouncements();
    return ok(res, items);
  } catch (err) {
    next(err);
  }
});

// Blog Posts API
router.get('/posts', async (req, res, next) => {
  try {
    const data = await postService.listPosts({
      category_id: req.query.category_id || '',
      tag: req.query.tag || '',
      q: req.query.q || '',
      status: 'published',
      page: req.query.page || 1,
      limit: Math.min(50, Number(req.query.limit) || 9),
    });
    return ok(res, data);
  } catch (err) {
    next(err);
  }
});

router.get('/posts/:slug', async (req, res, next) => {
  try {
    const post = await postService.getPostBySlug(req.params.slug);
    if (!post) return fail(res, 'Post not found.', 404);
    return ok(res, post);
  } catch (err) {
    next(err);
  }
});

// Global Search API
router.get('/search', async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim();
    const limit = Math.min(30, Number(req.query.limit) || 10);
    if (!q) {
      return ok(res, { q: '', resources: [], quizzes: [], posts: [] });
    }
    const [resources, quizzes, posts] = await Promise.all([
      resourceService.listResources({ q, status: 'published', page: 1, limit }),
      quizService.listQuizzes({ q, status: 'published', page: 1, limit }),
      postService.listPosts({ q, status: 'published', page: 1, limit }),
    ]);
    return ok(res, {
      q,
      resources: resources.items,
      quizzes: quizzes.items,
      posts: posts.items,
    });
  } catch (err) {
    next(err);
  }
});

// Comments API
router.get('/comments', async (req, res, next) => {
  try {
    const data = await commentService.listComments({
      parentType: req.query.parent_type || '',
      parentId: req.query.parent_id || '',
      status: 'approved',
      page: req.query.page || 1,
      limit: Math.min(50, Number(req.query.limit) || 20),
    });
    return ok(res, data);
  } catch (err) {
    next(err);
  }
});

const commentSchema = z.object({
  parent_type: z.enum(['home', 'post', 'resource']),
  parent_id: z.string().uuid().nullable().optional(),
  body: z.string().trim().min(2, 'Comment must be at least 2 characters.').max(2000),
  _website: z.string().optional(), // honeypot
});

router.post('/comments', formSubmitLimiter, requireAuth, verifyCsrf, async (req, res, next) => {
  try {
    if (req.body._website) {
      return fail(res, 'Spam detected.', 400);
    }
    const parsed = commentSchema.safeParse({
      parent_type: req.body.parent_type,
      parent_id: req.body.parent_id || null,
      body: req.body.body,
      _website: req.body._website,
    });
    if (!parsed.success) {
      return fail(res, parsed.error.issues[0]?.message || 'Invalid comment input.', 400);
    }

    const comment = await commentService.createComment({
      parentType: parsed.data.parent_type,
      parentId: parsed.data.parent_id || null,
      user: req.user,
      body: parsed.data.body,
    });

    return ok(
      res,
      {
        comment,
        pendingModeration: comment.status === 'pending',
      },
      201
    );
  } catch (err) {
    next(err);
  }
});

// Contact API
const contactSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email(),
  subject: z.string().trim().min(2).max(160),
  message: z.string().trim().min(5).max(5000),
  _website: z.string().optional(),
});

router.post('/contact', formSubmitLimiter, verifyCsrf, async (req, res, next) => {
  try {
    if (req.body._website) return fail(res, 'Spam detected.', 400);
    const parsed = contactSchema.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, parsed.error.issues[0]?.message || 'Please fill in all fields accurately.', 400);
    }

    const admin = getSupabaseAdmin();
    const row = {
      name: sanitizePlainText(parsed.data.name),
      email: parsed.data.email.toLowerCase(),
      subject: sanitizePlainText(parsed.data.subject),
      message: sanitizePlainText(parsed.data.message),
      is_read: false,
    };

    const { data, error } = await admin.from('contact_messages').insert(row).select('*').single();
    if (error) throw error;

    const settings = await settingsService.getAllSettings();
    const notifyTo = env.ADMIN_NOTIFY_EMAIL || settings?.general?.email;
    if (notifyTo) {
      await sendMailSafe({
        to: notifyTo,
        subject: `[Study Hub Contact] ${row.subject}`,
        text: `From: ${row.name} (${row.email})\n\n${row.message}`,
      });
    }

    return ok(res, { id: data.id, sent: true }, 201);
  } catch (err) {
    next(err);
  }
});

// Auth API
const registerSchema = z.object({
  full_name: z.string().trim().min(2).max(100),
  email: z.string().trim().email(),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters.')
    .regex(/[A-Za-z]/, 'Password must contain a letter.')
    .regex(/[0-9]/, 'Password must contain a number.'),
});

router.post('/auth/register', authLimiter, verifyCsrf, async (req, res, next) => {
  try {
    const settings = await settingsService.getAllSettings();
    if (settings?.discussion?.registration_enabled === false) {
      return fail(res, 'New student registration is currently disabled by administrator.', 403);
    }
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, parsed.error.issues[0]?.message || 'Invalid registration data.', 400);
    }

    const anon = getSupabaseAnon();
    const { data, error } = await anon.auth.signUp({
      email: parsed.data.email.toLowerCase(),
      password: parsed.data.password,
      options: {
        data: { full_name: sanitizePlainText(parsed.data.full_name) },
        emailRedirectTo: `${env.APP_URL}/auth/callback`,
      },
    });
    if (error) return fail(res, error.message, 400);

    if (data.session) {
      setAuthCookies(res, data.session);
    }
    return ok(
      res,
      {
        user: data.user ? { id: data.user.id, email: data.user.email } : null,
        needsEmailVerification: !data.session,
      },
      201
    );
  } catch (err) {
    next(err);
  }
});

router.post('/auth/login', authLimiter, verifyCsrf, async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    if (!email || !password) return fail(res, 'Email and password are required.', 400);

    const anon = getSupabaseAnon();
    const admin = getSupabaseAdmin();
    const { data, error } = await anon.auth.signInWithPassword({ email, password });
    if (error || !data?.session) {
      return fail(res, error?.message || 'Invalid email or password.', 401);
    }

    const { data: profile } = await admin
      .from('profiles')
      .select('id, email, full_name, role, is_active')
      .eq('id', data.user.id)
      .maybeSingle();

    if (profile && profile.is_active === false) {
      return fail(res, 'Your account has been disabled by an administrator.', 403);
    }

    setAuthCookies(res, data.session);
    return ok(res, { user: profile || { id: data.user.id, email: data.user.email, role: 'student' } });
  } catch (err) {
    next(err);
  }
});

router.post('/auth/logout', verifyCsrf, (req, res) => {
  clearAuthCookies(res);
  return ok(res, { loggedOut: true });
});

router.post('/auth/forgot-password', authLimiter, verifyCsrf, async (req, res, next) => {
  if (res.locals.localPreview) return fail(res, 'Email recovery is unavailable in local preview.', 400);
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!email) return fail(res, 'Please enter your email address.', 400);
    const anon = getSupabaseAnon();
    await anon.auth.resetPasswordForEmail(email, {
      redirectTo: `${env.APP_URL}/reset-password`,
    });
    return ok(res, { message: 'If that email exists, a password reset link has been sent.' });
  } catch (err) {
    next(err);
  }
});

router.get('/auth/me', (req, res) => {
  return ok(res, { user: req.user || null });
});

// Staff Upload API (Admin/Editor only; CSRF verified after multer parses multipart body/headers)
router.post('/upload', requireStaff, upload.single('file'), verifyCsrf, async (req, res, next) => {
  try {
    const folder = req.body.folder === 'avatars' ? 'avatars' : req.body.folder === 'images' ? 'images' : 'files';
    const mediaRow = await mediaService.uploadToStorage(req.file, req.user.id, folder);
    return ok(res, mediaRow, 201);
  } catch (err) {
    next(err);
  }
});

module.exports = router;

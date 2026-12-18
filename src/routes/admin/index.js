const express = require('express');
const multer = require('multer');
const { parse: parseCsv } = require('csv-parse/sync');
const archiver = require('archiver');
const { env } = require('../../config/env');
const { MAX_UPLOAD_BYTES } = require('../../config/constants');
const { getSupabaseAdmin, getSupabaseAnon } = require('../../config/supabase');
const { requireStaff, requireAdmin } = require('../../middleware/roles');
const { verifyCsrf } = require('../../middleware/csrf');
const resourceService = require('../../services/resources');
const quizService = require('../../services/quizzes');
const postService = require('../../services/posts');
const commentService = require('../../services/comments');
const mediaService = require('../../services/media');
const settingsService = require('../../services/settings');
const seoService = require('../../services/seo');
const dashboardService = require('../../services/dashboard');
const upgradesService = require('../../services/upgrades');
const cache = require('../../utils/cache');
const { sanitizePlainText, sanitizeRichHtml, isSafeHttpUrl } = require('../../utils/sanitize');

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES },
});

// Protect every /admin route: must be admin or editor
router.use(requireStaff);

// Inject admin sidebar badge counts & common locals
router.use(async (req, res, next) => {
  res.locals.isAdminLayout = true;
  res.locals.addLinks = [
    ['resources/new', 'Resource', 'Assignments, books, papers or videos', 'book-open'],
    ['quizzes/new', 'Quiz', 'Add questions and correct answers', 'clipboard'],
    ['posts/new', 'Blog post', 'Write a guide or news update', 'edit'],
    ['pages/new', 'Page', 'Create a permanent site page', 'file-plus'],
    ['media', 'Media', 'Upload files and images', 'layers'],
    ['announcements', 'Announcement', 'Show a notice on the homepage', 'bell'],
    ...(req.user.role === 'admin' ? [
      ['catalog?kind=program', 'Program', 'Add a degree or study program', 'graduation-cap'],
      ['catalog', 'Category', 'Organize resources and blog posts', 'folder'],
      ['users', 'User', 'Create a student or staff account', 'users'],
    ] : []),
  ];
  res.locals.adminNotice = req.query.notice || '';
  res.locals.adminError = req.query.err || '';
  try {
    const admin = getSupabaseAdmin();
    const [{ count: pendingComments }, { count: unreadMessages }] = await Promise.all([
      admin.from('comments').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
      admin.from('contact_messages').select('id', { count: 'exact', head: true }).eq('is_read', false),
    ]);
    res.locals.adminBadges = {
      pendingComments: pendingComments || 0,
      unreadMessages: unreadMessages || 0,
    };
  } catch {
    res.locals.adminBadges = { pendingComments: 0, unreadMessages: 0 };
  }
  next();
});

router.use('/catalog', requireAdmin, require('./catalog'));

function noticeRedirect(res, path, msg) {
  const sep = path.includes('?') ? '&' : '?';
  return res.redirect(`${path}${sep}notice=${encodeURIComponent(msg)}`);
}

function errorRedirect(res, path, err) {
  const sep = path.includes('?') ? '&' : '?';
  return res.redirect(`${path}${sep}err=${encodeURIComponent(err)}`);
}

function parseIds(raw) {
  if (Array.isArray(raw)) return raw.filter(Boolean);
  if (typeof raw === 'string' && raw.trim()) return raw.split(',').map((s) => s.trim()).filter(Boolean);
  return [];
}

function csvEscape(val) {
  const s = String(val ?? '');
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

// ============================================================
// 1. DASHBOARD
// ============================================================
router.get('/', async (req, res, next) => {
  try {
    const stats = await dashboardService.getAdminDashboardStats();
    res.render('admin/dashboard', {
      title: 'Dashboard — Admin',
      activeNav: 'dashboard',
      stats,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/posts/quick-draft', verifyCsrf, async (req, res, next) => {
  try {
    const title = sanitizePlainText(req.body.title || '');
    const content = sanitizeRichHtml(req.body.content || '');
    if (!title) return errorRedirect(res, '/admin', 'Quick Draft requires a title.');
    await postService.createPost({ title, content, status: 'draft' }, req.user.id);
    return noticeRedirect(res, '/admin', 'Quick draft saved!');
  } catch (err) {
    next(err);
  }
});

// ============================================================
// 2. RESOURCES
// ============================================================
router.get('/resources', async (req, res, next) => {
  try {
    const filters = {
      category: req.query.category || '',
      program_id: req.query.program || '',
      status: req.query.status || 'all',
      q: req.query.q || '',
      sort: req.query.sort || 'newest',
      page: Math.max(1, Number(req.query.page) || 1),
      limit: 15,
      includeCounts: true,
    };

    const [listing, programs] = await Promise.all([
      resourceService.listResources(filters),
      settingsService.getPrograms(),
    ]);

    res.render('admin/resources-list', {
      title: 'Resources — Admin',
      activeNav: filters.category ? `res-${filters.category}` : 'resources',
      listing,
      programs,
      filters,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/resources/new', async (req, res, next) => {
  try {
    const programs = await settingsService.getPrograms();
    res.render('admin/resource-form', {
      title: 'Add New Resource — Admin',
      activeNav: 'resources-new',
      resource: {
        category: req.query.category || 'solved-assignments', status: 'published',
        course_code: sanitizePlainText(req.query.code).slice(0, 30),
        program_id: req.query.program, title: sanitizePlainText(req.query.title).slice(0, 180),
      },
      programs,
      isEdit: false,
    });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/resources/save',
  upload.fields([
    { name: 'resource_file', maxCount: 1 },
    { name: 'thumbnail_file', maxCount: 1 },
  ]),
  verifyCsrf,
  async (req, res, next) => {
    try {
      const id = req.body.id || '';
      let fileUrl = (req.body.file_url || '').trim();
      let filePath = (req.body.file_path || '').trim();
      let thumbnailUrl = (req.body.thumbnail_url || '').trim();
      if (!sanitizePlainText(req.body.title)) throw new Error('Enter a resource title.');
      if (!res.locals.resourceCategories.some(c => c.slug === req.body.category)) throw new Error('Choose a valid category.');
      if ([fileUrl, thumbnailUrl, req.body.video_url].some(url => url && !isSafeHttpUrl(url))) {
        throw new Error('Use a valid file, image or video link.');
      }

      if (req.files?.resource_file?.[0]) {
        const uploaded = await mediaService.uploadToStorage(req.files.resource_file[0], req.user.id, 'files');
        fileUrl = uploaded.url;
        filePath = uploaded.path;
      }
      if (req.files?.thumbnail_file?.[0]) {
        const thumb = await mediaService.uploadToStorage(req.files.thumbnail_file[0], req.user.id, 'images');
        thumbnailUrl = thumb.url;
      }

      const payload = {
        title: req.body.title,
        slug: req.body.slug,
        category: req.body.category,
        program_id: req.body.program_id || null,
        course_code: req.body.course_code,
        semester: req.body.semester,
        level: req.body.level,
        format: req.body.format || 'PDF',
        assignment_no: req.body.assignment_no || '',
        medium: req.body.medium || 'English',
        file_size_label: req.body.file_size_label || '',
        description: req.body.description,
        file_url: fileUrl,
        file_path: filePath,
        thumbnail_url: thumbnailUrl,
        video_url: req.body.video_url,
        status: req.body.status || 'published',
      };

      if (id) {
        const updated = await resourceService.updateResource(id, payload, req.user.id);
        return noticeRedirect(res, `/admin/resources/${updated.id}/edit`, 'Resource updated successfully.');
      }
      const created = await resourceService.createResource(payload, req.user.id);
      return noticeRedirect(res, `/admin/resources/${created.id}/edit`, created.status === 'published' ? 'Resource published successfully.' : 'Resource saved.');
    } catch (err) {
      return errorRedirect(res, '/admin/resources', err.message);
    }
  }
);

router.get('/resources/:id/edit', async (req, res, next) => {
  try {
    const [resource, programs] = await Promise.all([
      resourceService.getResourceById(req.params.id),
      settingsService.getPrograms(),
    ]);
    if (!resource) return errorRedirect(res, '/admin/resources', 'Resource not found.');
    res.render('admin/resource-form', {
      title: `Edit Resource — ${resource.title}`,
      activeNav: 'resources',
      resource,
      programs,
      isEdit: true,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/resources/:id/quick-edit', verifyCsrf, async (req, res, next) => {
  try {
    await resourceService.updateResource(
      req.params.id,
      {
        title: req.body.title,
        course_code: req.body.course_code,
        semester: req.body.semester,
        status: req.body.status,
      },
      req.user.id
    );
    return res.json({ ok: true, data: { updated: true }, error: null });
  } catch (err) {
    return res.status(400).json({ ok: false, data: null, error: err.message });
  }
});

router.post('/resources/:id/duplicate', verifyCsrf, async (req, res, next) => {
  try {
    const copy = await resourceService.duplicateResource(req.params.id, req.user.id);
    return noticeRedirect(res, `/admin/resources/${copy.id}/edit`, 'Resource duplicated as draft.');
  } catch (err) {
    next(err);
  }
});

router.post('/resources/bulk', verifyCsrf, async (req, res, next) => {
  try {
    const ids = parseIds(req.body.ids);
    const action = req.body.bulk_action;
    if (ids.length === 0 || !action) {
      return errorRedirect(res, '/admin/resources', 'Please select items and a bulk action.');
    }
    if (action === 'export_zip') {
      return res.redirect(`/admin/tools/export-zip?ids=${encodeURIComponent(ids.join(','))}`);
    }
    await resourceService.bulkUpdateResources(ids, action, req.user.id);
    return noticeRedirect(res, '/admin/resources', `Bulk action "${action}" applied to ${ids.length} item(s).`);
  } catch (err) {
    next(err);
  }
});

router.get('/resources/import', async (req, res, next) => {
  try {
    const programs = await settingsService.getPrograms();
    res.render('admin/resources-import', {
      title: 'Bulk Import Resources — Admin',
      activeNav: 'resources-import',
      programs,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/resources/import', upload.single('csv_file'), verifyCsrf, async (req, res, next) => {
  try {
    const programs = await settingsService.getPrograms();
    const programBySlug = new Map(programs.map((p) => [p.slug.toLowerCase(), p.id]));
    const programByName = new Map(programs.map((p) => [p.name.toLowerCase(), p.id]));

    let rows = [];
    if (req.file && req.file.buffer) {
      const records = parseCsv(req.file.buffer.toString('utf8'), {
        columns: true,
        skip_empty_lines: true,
        trim: true,
      });
      rows = records.map((r) => ({
        title: r.title,
        category: r.category || req.body.default_category || 'solved-assignments',
        course_code: r.course_code || '',
        semester: r.semester || '',
        level: r.level || '',
        program_id:
          programBySlug.get(String(r.program || '').toLowerCase()) ||
          programByName.get(String(r.program || '').toLowerCase()) ||
          req.body.default_program_id ||
          null,
        file_url: r.file_url || '',
        video_url: r.video_url || '',
        description: r.description || '',
        status: r.status || 'published',
      }));
    } else if (req.body.pasted_lines) {
      const lines = String(req.body.pasted_lines).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      for (const line of lines) {
        const parts = line.split('|').map((p) => p.trim());
        if (!parts[0]) continue;
        rows.push({
          title: parts[0],
          category: parts[1] || req.body.default_category || 'solved-assignments',
          course_code: parts[2] || '',
          semester: parts[3] || '',
          program_id: req.body.default_program_id || null,
          file_url: parts[4] || '',
          description: parts[5] || '',
          status: 'published',
        });
      }
    }

    const created = await resourceService.bulkImportResources(rows, req.user.id);
    return noticeRedirect(res, '/admin/resources', `Imported ${created.length} resource(s) successfully.`);
  } catch (err) {
    return errorRedirect(res, '/admin/resources/import', `Import failed: ${err.message}`);
  }
});

// ============================================================
// 3. QUIZZES
// ============================================================
router.get('/quizzes', async (req, res, next) => {
  try {
    const filters = {
      q: req.query.q || '',
      program_id: req.query.program || '',
      status: req.query.status || 'all',
      page: Math.max(1, Number(req.query.page) || 1),
      limit: 15,
      includeCounts: true,
    };
    const [listing, programs] = await Promise.all([
      quizService.listQuizzes(filters),
      settingsService.getPrograms(),
    ]);
    res.render('admin/quizzes-list', {
      title: 'Quizzes — Admin',
      activeNav: 'quizzes',
      listing,
      programs,
      filters,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/quizzes/new', async (req, res, next) => {
  try {
    const programs = await settingsService.getPrograms();
    res.render('admin/quiz-form', {
      title: 'Create Quiz — Admin',
      activeNav: 'quizzes-new',
      quiz: { time_limit_min: 15, pass_percent: 50, status: 'published' },
      questions: [],
      programs,
      isEdit: false,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/quizzes/:id/edit', async (req, res, next) => {
  try {
    const [quiz, questions, programs] = await Promise.all([
      quizService.getQuizById(req.params.id),
      quizService.getQuestionsForAdmin(req.params.id),
      settingsService.getPrograms(),
    ]);
    if (!quiz) return errorRedirect(res, '/admin/quizzes', 'Quiz not found.');
    res.render('admin/quiz-form', {
      title: `Edit Quiz — ${quiz.title}`,
      activeNav: 'quizzes',
      quiz,
      questions,
      programs,
      isEdit: true,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/quizzes/save', verifyCsrf, async (req, res, next) => {
  try {
    const id = req.body.id || '';
    const questions = JSON.parse(req.body.questions_json || 'null');
    if (!Array.isArray(questions)) throw new Error('The question editor did not load. Refresh and try again.');
    if (!questions.length && !['draft','trash'].includes(req.body.status)) {
      throw new Error('Add a question before publishing or save a draft.');
    }
    quizService.validateQuestions(questions);

    const payload = {
      title: req.body.title,
      slug: req.body.slug,
      course_code: req.body.course_code,
      program_id: req.body.program_id || null,
      description: req.body.description,
      time_limit_min: req.body.time_limit_min,
      pass_percent: req.body.pass_percent,
      status: req.body.status || 'published',
      questions,
    };

    if (id) {
      const updated = await quizService.updateQuiz(id, payload, req.user.id);
      return noticeRedirect(res, `/admin/quizzes/${updated.id}/edit`, 'Quiz and questions updated.');
    }
    const created = await quizService.createQuiz(payload, req.user.id);
    return noticeRedirect(res, `/admin/quizzes/${created.id}/edit`, 'Quiz created successfully.');
  } catch (err) {
    return errorRedirect(res, '/admin/quizzes', err.message);
  }
});

router.post('/quizzes/:id/import-questions', upload.single('csv_file'), verifyCsrf, async (req, res, next) => {
  try {
    const quizId = req.params.id;
    const existing = await quizService.getQuestionsForAdmin(quizId);
    const imported = [];

    if (req.file && req.file.buffer) {
      const records = parseCsv(req.file.buffer.toString('utf8'), {
        columns: true,
        skip_empty_lines: true,
        trim: true,
      });
      for (const r of records) {
        imported.push({
          question: r.question,
          option_a: r.option_a,
          option_b: r.option_b,
          option_c: r.option_c || '',
          option_d: r.option_d || '',
          correct: r.correct || 'a',
          explanation: r.explanation || '',
        });
      }
    } else if (req.body.pasted_questions) {
      const lines = String(req.body.pasted_questions).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      for (const line of lines) {
        const parts = line.split('|').map((p) => p.trim());
        if (parts.length < 4) continue;
        imported.push({
          question: parts[0],
          option_a: parts[1],
          option_b: parts[2],
          option_c: parts[3] || '',
          option_d: parts[4] || '',
          correct: (parts[5] || 'a').toLowerCase(),
          explanation: parts[6] || '',
        });
      }
    }

    if (!imported.length) throw new Error('Choose a CSV file or paste questions to import.');
    const merged = existing.concat(imported);
    await quizService.saveQuizQuestions(quizId, merged, req.user.id);
    return noticeRedirect(res, `/admin/quizzes/${quizId}/edit`, `Imported ${imported.length} question(s).`);
  } catch (err) {
    return errorRedirect(res, `/admin/quizzes/${req.params.id}/edit`, err.message);
  }
});

router.get('/quizzes/:id/attempts', async (req, res, next) => {
  try {
    const [quiz, stats] = await Promise.all([
      quizService.getQuizById(req.params.id),
      quizService.getQuizStats(req.params.id),
    ]);
    if (!quiz) return errorRedirect(res, '/admin/quizzes', 'Quiz not found.');
    res.render('admin/quiz-attempts', {
      title: `Attempts — ${quiz.title}`,
      activeNav: 'quizzes',
      quiz,
      stats,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/quizzes/bulk', verifyCsrf, async (req, res, next) => {
  try {
    const ids = parseIds(req.body.ids);
    const action = req.body.bulk_action;
    if (ids.length && action) {
      await quizService.bulkUpdateQuizzes(ids, action, req.user.id);
    }
    return noticeRedirect(res, '/admin/quizzes', 'Bulk action completed.');
  } catch (err) {
    next(err);
  }
});

// ============================================================
// 4. POSTS
// ============================================================
router.get('/posts', async (req, res, next) => {
  try {
    const filters = {
      status: req.query.status || 'all',
      q: req.query.q || '',
      category_id: req.query.category || '',
      page: Math.max(1, Number(req.query.page) || 1),
      limit: 15,
      includeCounts: true,
    };
    const [listing, blogCategories] = await Promise.all([
      postService.listPosts(filters),
      settingsService.getCategories('blog'),
    ]);
    res.render('admin/posts-list', {
      title: 'Blog Posts — Admin',
      activeNav: 'posts',
      listing,
      blogCategories,
      filters,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/posts/new', async (req, res, next) => {
  try {
    const blogCategories = await settingsService.getCategories('blog');
    res.render('admin/post-form', {
      title: 'Add New Post — Admin',
      activeNav: 'posts-new',
      post: { status: 'published', tags: [] },
      blogCategories,
      isEdit: false,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/posts/:id/edit', async (req, res, next) => {
  try {
    const [post, blogCategories] = await Promise.all([
      postService.getPostById(req.params.id),
      settingsService.getCategories('blog'),
    ]);
    if (!post) return errorRedirect(res, '/admin/posts', 'Post not found.');
    res.render('admin/post-form', {
      title: `Edit Post — ${post.title}`,
      activeNav: 'posts',
      post,
      blogCategories,
      isEdit: true,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/posts/save', upload.single('cover_file'), verifyCsrf, async (req, res, next) => {
  try {
    const id = req.body.id || '';
    let coverUrl = (req.body.cover_url || '').trim();
    if (req.file) {
      const uploaded = await mediaService.uploadToStorage(req.file, req.user.id, 'images');
      coverUrl = uploaded.url;
    }

    const payload = {
      title: req.body.title,
      slug: req.body.slug,
      content: req.body.content,
      excerpt: req.body.excerpt,
      cover_url: coverUrl,
      category_id: req.body.category_id || null,
      tags: req.body.tags,
      status: req.body.status || 'published',
      meta_title: req.body.meta_title,
      meta_description: req.body.meta_description,
      published_at: req.body.published_at || undefined,
    };

    if (id) {
      const updated = await postService.updatePost(id, payload, req.user.id);
      return noticeRedirect(res, `/admin/posts/${updated.id}/edit`, 'Post updated.');
    }
    const created = await postService.createPost(payload, req.user.id);
    return noticeRedirect(res, `/admin/posts/${created.id}/edit`, 'Post published.');
  } catch (err) {
    return errorRedirect(res, '/admin/posts', err.message);
  }
});

router.post('/posts/bulk', verifyCsrf, async (req, res, next) => {
  try {
    const ids = parseIds(req.body.ids);
    const action = req.body.bulk_action;
    if (ids.length && action) {
      await postService.bulkUpdatePosts(ids, action, req.user.id);
    }
    return noticeRedirect(res, '/admin/posts', 'Bulk action completed.');
  } catch (err) {
    next(err);
  }
});

// ============================================================
// 5. PAGES
// ============================================================
router.get('/pages', async (req, res, next) => {
  try {
    const pages = await postService.listPages({ q: req.query.q || '' });
    res.render('admin/pages-list', {
      title: 'Pages — Admin',
      activeNav: 'pages',
      pages,
      q: req.query.q || '',
    });
  } catch (err) {
    next(err);
  }
});

router.get('/pages/new', (req, res) => {
  res.render('admin/page-form', {
    title: 'Add New Page — Admin',
    activeNav: 'pages-new',
    page: { status: 'published' },
    isEdit: false,
  });
});

router.get('/pages/:id/edit', async (req, res, next) => {
  try {
    const page = await postService.getPageById(req.params.id);
    if (!page) return errorRedirect(res, '/admin/pages', 'Page not found.');
    res.render('admin/page-form', {
      title: `Edit Page — ${page.title}`,
      activeNav: 'pages',
      page,
      isEdit: true,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/pages/save', verifyCsrf, async (req, res, next) => {
  try {
    const saved = await postService.savePage(req.body.id || null, req.body, req.user.id);
    return noticeRedirect(res, `/admin/pages/${saved.id}/edit`, 'Page saved successfully.');
  } catch (err) {
    return errorRedirect(res, '/admin/pages', err.message);
  }
});

router.post('/pages/:id/delete', verifyCsrf, async (req, res, next) => {
  try {
    await postService.deletePage(req.params.id, req.user.id);
    return noticeRedirect(res, '/admin/pages', 'Page deleted.');
  } catch (err) {
    next(err);
  }
});

// ============================================================
// 6. MEDIA LIBRARY
// ============================================================
router.get('/media', async (req, res, next) => {
  try {
    const filters = {
      q: req.query.q || '',
      type: req.query.type || 'all',
      page: Math.max(1, Number(req.query.page) || 1),
      limit: 24,
    };
    const listing = await mediaService.listMedia(filters);
    if (req.query.picker === '1') return res.json(listing);
    res.render('admin/media', {
      title: 'Media Library — Admin',
      activeNav: 'media',
      listing,
      filters,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/media/:id/delete', verifyCsrf, async (req, res, next) => {
  try {
    await mediaService.deleteMedia(req.params.id, req.user.id);
    return noticeRedirect(res, '/admin/media', 'Media file deleted.');
  } catch (err) {
    next(err);
  }
});

// ============================================================
// 7. COMMENTS
// ============================================================
router.get('/comments', async (req, res, next) => {
  try {
    const filters = {
      status: req.query.status || 'all',
      q: req.query.q || '',
      page: Math.max(1, Number(req.query.page) || 1),
      limit: 20,
      includeCounts: true,
    };
    const listing = await commentService.listComments(filters);
    res.render('admin/comments', {
      title: 'Comments — Admin',
      activeNav: 'comments',
      listing,
      filters,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/comments/:id/action', verifyCsrf, async (req, res, next) => {
  try {
    const action = req.body.action;
    if (action === 'reply') {
      await commentService.replyComment(req.params.id, req.body.reply_body, req.user.id);
      return noticeRedirect(res, '/admin/comments', 'Reply posted and comment approved.');
    }
    await commentService.moderateComment(req.params.id, action, req.user.id);
    return noticeRedirect(res, '/admin/comments', `Comment updated (${action}).`);
  } catch (err) {
    next(err);
  }
});

router.post('/comments/bulk', verifyCsrf, async (req, res, next) => {
  try {
    const ids = parseIds(req.body.ids);
    const action = req.body.bulk_action;
    if (ids.length && action) {
      await commentService.bulkModerateComments(ids, action, req.user.id);
    }
    return noticeRedirect(res, '/admin/comments', 'Comments updated.');
  } catch (err) {
    next(err);
  }
});

// ============================================================
// 8. USERS (Admin-only)
// ============================================================
router.get('/users', requireAdmin, async (req, res, next) => {
  try {
    const admin = getSupabaseAdmin();
    const q = String(req.query.q || '').trim();
    const roleFilter = req.query.role || '';
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = 20;
    const from = (page - 1) * limit;

    let query = admin.from('profiles').select('*', { count: 'exact' });
    if (roleFilter) query = query.eq('role', roleFilter);
    if (q) query = query.or(`full_name.ilike.%${q}%,email.ilike.%${q}%`);
    query = query.order('created_at', { ascending: false }).range(from, from + limit - 1);

    const { data, count, error } = await query;
    if (error) throw error;

    res.render('admin/users', {
      title: 'Users — Admin',
      activeNav: 'users',
      users: data || [],
      total: count || 0,
      page,
      totalPages: Math.max(1, Math.ceil((count || 0) / limit)),
      filters: { q, role: roleFilter },
    });
  } catch (err) {
    next(err);
  }
});

router.post('/users/create', requireAdmin, verifyCsrf, async (req, res, next) => {
  try {
    const admin = getSupabaseAdmin();
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const fullName = sanitizePlainText(req.body.full_name || '');
    const role = ['admin', 'editor', 'student'].includes(req.body.role) ? req.body.role : 'student';

    if (!email || password.length < 8) {
      return errorRedirect(res, '/admin/users', 'Valid email and 8+ char password required.');
    }

    const { data, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: fullName },
    });
    if (error) return errorRedirect(res, '/admin/users', error.message);

    await admin
      .from('profiles')
      .upsert({ id: data.user.id, email, full_name: fullName || email.split('@')[0], role, is_active: true });

    await settingsService.logActivity({ userId: req.user.id, action: 'create_user', entity: 'user', entityId: data.user.id, details: { email, role } });
    return noticeRedirect(res, '/admin/users', `User ${email} created as ${role}.`);
  } catch (err) {
    next(err);
  }
});

router.post('/users/:id/update', requireAdmin, verifyCsrf, async (req, res, next) => {
  try {
    const admin = getSupabaseAdmin();
    const targetId = req.params.id;
    const role = ['admin', 'editor', 'student'].includes(req.body.role) ? req.body.role : undefined;
    const isActive = req.body.is_active === 'true' || req.body.is_active === '1' || req.body.is_active === true;

    const updates = { is_active: isActive };
    if (targetId === req.user.id && (!isActive || (role && role !== 'admin'))) {
      return errorRedirect(res, '/admin/users', 'Keep your own administrator account active.');
    }
    if (role) updates.role = role;

    const { error } = await admin.from('profiles').update(updates).eq('id', targetId);
    if (error) throw error;

    await settingsService.logActivity({ userId: req.user.id, action: 'update_user', entity: 'user', entityId: targetId, details: updates });
    return noticeRedirect(res, '/admin/users', 'User permissions updated.');
  } catch (err) {
    next(err);
  }
});

router.post('/users/:id/reset-password', requireAdmin, verifyCsrf, async (req, res, next) => {
  if (res.locals.localPreview) return errorRedirect(res, '/admin/users', 'Email recovery is unavailable in local preview.');
  try {
    const admin = getSupabaseAdmin();
    const { data: prof } = await admin.from('profiles').select('email').eq('id', req.params.id).maybeSingle();
    if (!prof?.email) return errorRedirect(res, '/admin/users', 'User email not found.');
    const anon = getSupabaseAnon();
    const { error } = await anon.auth.resetPasswordForEmail(prof.email, { redirectTo: `${env.APP_URL}/reset-password` });
    if (error) return errorRedirect(res, '/admin/users', error.message);
    await settingsService.logActivity({ userId: req.user.id, action: 'reset_password_email', entity: 'user', entityId: req.params.id });
    return noticeRedirect(res, '/admin/users', `Password reset link triggered for ${prof.email}.`);
  } catch (err) {
    next(err);
  }
});

router.post('/users/:id/delete', requireAdmin, verifyCsrf, async (req, res, next) => {
  try {
    if (req.params.id === req.user.id) {
      return errorRedirect(res, '/admin/users', 'You cannot delete your own account.');
    }
    const admin = getSupabaseAdmin();
    await admin.auth.admin.deleteUser(req.params.id);
    await admin.from('profiles').delete().eq('id', req.params.id);
    await settingsService.logActivity({ userId: req.user.id, action: 'delete_user', entity: 'user', entityId: req.params.id });
    return noticeRedirect(res, '/admin/users', 'User deleted.');
  } catch (err) {
    next(err);
  }
});

router.get('/users/:id/attempts', requireAdmin, async (req, res, next) => {
  try {
    const admin = getSupabaseAdmin();
    const [{ data: profile }, attempts] = await Promise.all([
      admin.from('profiles').select('*').eq('id', req.params.id).maybeSingle(),
      quizService.getUserAttempts(req.params.id),
    ]);
    if (!profile) return errorRedirect(res, '/admin/users', 'User not found.');
    res.render('admin/user-attempts', {
      title: `Attempts — ${profile.full_name}`,
      activeNav: 'users',
      targetUser: profile,
      attempts,
    });
  } catch (err) {
    next(err);
  }
});

// ============================================================
// 9. MESSAGES
// ============================================================
router.get('/messages', async (req, res, next) => {
  try {
    const admin = getSupabaseAdmin();
    const { data, error } = await admin
      .from('contact_messages')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) throw error;
    res.render('admin/messages', {
      title: 'Messages Inbox — Admin',
      activeNav: 'messages',
      messages: data || [],
    });
  } catch (err) {
    next(err);
  }
});

router.post('/messages/:id/toggle-read', verifyCsrf, async (req, res, next) => {
  try {
    const admin = getSupabaseAdmin();
    const nextRead = req.body.is_read === 'true';
    await admin.from('contact_messages').update({ is_read: nextRead }).eq('id', req.params.id);
    await settingsService.logActivity({ userId: req.user.id, action: 'toggle_read', entity: 'contact_message', entityId: req.params.id });
    return noticeRedirect(res, '/admin/messages', 'Message status updated.');
  } catch (err) {
    next(err);
  }
});

router.post('/messages/:id/delete', verifyCsrf, async (req, res, next) => {
  try {
    const admin = getSupabaseAdmin();
    await admin.from('contact_messages').delete().eq('id', req.params.id);
    await settingsService.logActivity({ userId: req.user.id, action: 'delete', entity: 'contact_message', entityId: req.params.id });
    return noticeRedirect(res, '/admin/messages', 'Message deleted.');
  } catch (err) {
    next(err);
  }
});

// ============================================================
// 10. APPEARANCE (Menus, Theme Colors, Logo/Favicon, Homepage Sections)
// ============================================================
router.get('/appearance', async (req, res, next) => {
  try {
    const [settings, menus, pages] = await Promise.all([
      settingsService.getAllSettings(),
      settingsService.getMenus(),
      postService.listPages({ status: 'published' }),
    ]);
    res.render('admin/appearance', {
      title: 'Appearance & Menus — Admin',
      activeNav: 'appearance',
      settings,
      menus,
      pages,
    });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/appearance/save',
  upload.fields([
    { name: 'logo_file', maxCount: 1 },
    { name: 'favicon_file', maxCount: 1 },
  ]),
  verifyCsrf,
  async (req, res, next) => {
    try {
      const current = await settingsService.getAllSettings();
      let logoUrl = (req.body.logo_url ?? current.appearance.logo_url ?? '').trim();
      let faviconUrl = (req.body.favicon_url ?? current.appearance.favicon_url ?? '').trim();

      if (req.files?.logo_file?.[0]) {
        const up = await mediaService.uploadToStorage(req.files.logo_file[0], req.user.id, 'images');
        logoUrl = up.url;
      }
      if (req.files?.favicon_file?.[0]) {
        const up = await mediaService.uploadToStorage(req.files.favicon_file[0], req.user.id, 'images');
        faviconUrl = up.url;
      }

      let homepageSections = current.appearance.homepage_sections;
      if (req.body.homepage_sections_json) {
        homepageSections = JSON.parse(req.body.homepage_sections_json);
      }

      await settingsService.updateSetting(
        'appearance',
        {
          primary_color: /^#[0-9a-fA-F]{6}$/.test(req.body.primary_color || '') ? req.body.primary_color : current.appearance.primary_color,
          accent_color: /^#[0-9a-fA-F]{6}$/.test(req.body.accent_color || '') ? req.body.accent_color : current.appearance.accent_color,
          logo_url: logoUrl,
          favicon_url: faviconUrl,
          homepage_sections: homepageSections,
          ad_slots: {
            enabled: req.body.ad_slots_enabled === 'on' || req.body.ad_slots_enabled === 'true',
            header_banner_html: req.body.header_banner_html || '',
            sidebar_banner_html: req.body.sidebar_banner_html || '',
            download_banner_html: req.body.download_banner_html || '',
          },
        },
        req.user.id
      );

      return noticeRedirect(res, '/admin/appearance', 'Appearance settings saved.');
    } catch (err) {
      return errorRedirect(res, '/admin/appearance', err.message);
    }
  }
);

router.post('/appearance/menus/save', verifyCsrf, async (req, res, next) => {
  try {
    const location = req.body.location === 'footer' ? 'footer' : 'header';
    const items = JSON.parse(req.body.items_json || '[]');
    await settingsService.saveMenuItems(location, items, req.user.id);
    return noticeRedirect(res, '/admin/appearance', `${location === 'header' ? 'Header' : 'Footer'} menu saved.`);
  } catch (err) {
    return errorRedirect(res, '/admin/appearance', err.message);
  }
});

// ============================================================
// 11. SETTINGS (Admin-only)
// ============================================================
router.get('/settings', requireAdmin, async (req, res, next) => {
  try {
    const settings = await settingsService.getAllSettings();
    res.render('admin/settings', {
      title: 'Settings — Admin',
      activeNav: 'settings',
      settings,
      smtpConfigured: Boolean(env.SMTP_HOST && env.SMTP_USER),
    });
  } catch (err) {
    next(err);
  }
});

router.post('/settings/save', requireAdmin, verifyCsrf, async (req, res, next) => {
  try {
    await Promise.all([
      settingsService.updateSetting(
        'general',
        {
          site_name: sanitizePlainText(req.body.site_name || 'Study Hub'),
          tagline: sanitizePlainText(req.body.tagline || ''),
          email: sanitizePlainText(req.body.email || ''),
          phone: sanitizePlainText(req.body.phone || ''),
          whatsapp: sanitizePlainText(req.body.whatsapp || '').replace(/[^0-9]/g, ''),
          address: sanitizePlainText(req.body.address || ''),
          footer_text: sanitizePlainText(req.body.footer_text || ''),
          social_facebook: (req.body.social_facebook || '').trim(),
          social_youtube: (req.body.social_youtube || '').trim(),
          social_whatsapp: (req.body.social_whatsapp || '').trim(),
        },
        req.user.id
      ),
      settingsService.updateSetting(
        'reading',
        {
          items_per_page: Math.min(48, Math.max(4, Number(req.body.items_per_page) || 12)),
          quiz_per_page: Math.min(48, Math.max(4, Number(req.body.quiz_per_page) || 12)),
          blog_per_page: Math.min(36, Math.max(3, Number(req.body.blog_per_page) || 9)),
        },
        req.user.id
      ),
      settingsService.updateSetting(
        'discussion',
        {
          comment_moderation: req.body.comment_moderation === 'on' || req.body.comment_moderation === 'true',
          registration_enabled: req.body.registration_enabled === 'on' || req.body.registration_enabled === 'true',
        },
        req.user.id
      ),
      settingsService.updateSetting(
        'seo',
        {
          default_title: sanitizePlainText(req.body.default_title || ''),
          default_description: sanitizePlainText(req.body.default_description || ''),
          og_image: (req.body.og_image || '').trim(),
        },
        req.user.id
      ),
      settingsService.updateSetting(
        'scripts',
        {
          header_scripts: req.body.header_scripts || '',
          footer_scripts: req.body.footer_scripts || '',
          maintenance_mode: req.body.maintenance_mode === 'on' || req.body.maintenance_mode === 'true',
          maintenance_message: sanitizePlainText(req.body.maintenance_message || 'Site under maintenance.'),
        },
        req.user.id
      ),
    ]);

    return noticeRedirect(res, '/admin/settings', 'All settings saved.');
  } catch (err) {
    next(err);
  }
});

// ============================================================
// 12. TOOLS (CSV Export, ZIP Backup, Sitemap, Cache, Link Checker, Activity Log)
// ============================================================
router.get('/tools', async (req, res, next) => {
  try {
    const admin = getSupabaseAdmin();
    const { data: logs } = await admin
      .from('activity_log')
      .select('*, actor:profiles(full_name, email)')
      .order('created_at', { ascending: false })
      .limit(50);

    res.render('admin/tools', {
      title: 'Tools & Activity Log — Admin',
      activeNav: 'tools',
      logs: logs || [],
      linkCheckResults: null,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/tools/check-links', verifyCsrf, async (req, res, next) => {
  try {
    const admin = getSupabaseAdmin();
    const [{ data: logs }, linkCheckResults] = await Promise.all([
      admin.from('activity_log').select('*, actor:profiles(full_name, email)').order('created_at', { ascending: false }).limit(50),
      upgradesService.checkBrokenResourceLinks(30),
    ]);
    await settingsService.logActivity({ userId: req.user.id, action: 'check_links', entity: 'tools', details: { checked: linkCheckResults.length } });
    res.render('admin/tools', {
      title: 'Tools & Link Health — Admin',
      activeNav: 'tools',
      logs: logs || [],
      linkCheckResults,
    });
  } catch (err) {
    next(err);
  }
});

// ============================================================
// 13. ANNOUNCEMENTS & RESOURCE REQUESTS
// ============================================================
router.get('/announcements', async (req, res, next) => {
  try {
    const announcements = await upgradesService.listAllAnnouncements();
    res.render('admin/announcements', {
      title: 'Announcements — Admin',
      activeNav: 'announcements',
      announcements,
      editing: announcements.find(ann => ann.id === req.query.edit),
    });
  } catch (err) {
    next(err);
  }
});

router.post('/announcements/save', verifyCsrf, async (req, res, next) => {
  try {
    await upgradesService.saveAnnouncement(req.body.id || null, req.body, req.user.id);
    return noticeRedirect(res, '/admin/announcements', 'Announcement saved.');
  } catch (err) {
    return errorRedirect(res, '/admin/announcements', err.message);
  }
});

router.post('/announcements/:id/delete', verifyCsrf, async (req, res, next) => {
  try {
    await upgradesService.deleteAnnouncement(req.params.id, req.user.id);
    return noticeRedirect(res, '/admin/announcements', 'Announcement deleted.');
  } catch (err) {
    next(err);
  }
});

router.get('/requests', async (req, res, next) => {
  try {
    const listing = await upgradesService.listRequests({
      status: req.query.status || 'all',
      q: req.query.q || '',
      page: Math.max(1, Number(req.query.page) || 1),
      limit: 30,
    });
    res.render('admin/requests', {
      title: 'Student Resource Requests — Admin',
      activeNav: 'requests',
      listing,
      filters: { status: req.query.status || 'all', q: req.query.q || '' },
    });
  } catch (err) {
    next(err);
  }
});

router.post('/requests/:id/status', verifyCsrf, async (req, res, next) => {
  try {
    await upgradesService.updateRequestStatus(req.params.id, req.body.status, req.user.id);
    return noticeRedirect(res, '/admin/requests', 'Request status updated.');
  } catch (err) {
    next(err);
  }
});

router.post('/requests/:id/delete', verifyCsrf, async (req, res, next) => {
  try {
    await upgradesService.deleteRequest(req.params.id, req.user.id);
    return noticeRedirect(res, '/admin/requests', 'Request deleted.');
  } catch (err) {
    next(err);
  }
});

router.post('/tools/clear-cache', verifyCsrf, async (req, res) => {
  cache.clear();
  await settingsService.logActivity({ userId: req.user.id, action: 'clear_cache', entity: 'system' });
  return noticeRedirect(res, '/admin/tools', 'Application cache cleared.');
});

router.post('/tools/regenerate-sitemap', verifyCsrf, async (req, res, next) => {
  try {
    cache.del('sitemap:xml');
    await seoService.generateSitemapXml(env.APP_URL);
    await settingsService.logActivity({ userId: req.user.id, action: 'regenerate_sitemap', entity: 'system' });
    return noticeRedirect(res, '/admin/tools', 'Sitemap regenerated successfully.');
  } catch (err) {
    next(err);
  }
});

router.get('/tools/export/:type', async (req, res, next) => {
  try {
    const admin = getSupabaseAdmin();
    const type = req.params.type;
    let headers = [];
    let rows = [];

    if (type === 'resources') {
      const { data } = await admin.from('resources').select('*').order('created_at', { ascending: false }).limit(5000);
      headers = ['id', 'title', 'slug', 'category', 'course_code', 'semester', 'status', 'downloads', 'views', 'file_url', 'created_at'];
      rows = data || [];
    } else if (type === 'users') {
      const { data } = await admin.from('profiles').select('*').order('created_at', { ascending: false }).limit(5000);
      headers = ['id', 'full_name', 'email', 'role', 'is_active', 'created_at'];
      rows = data || [];
    } else if (type === 'attempts') {
      const { data } = await admin.from('attempts').select('id, quiz_id, user_id, score, total, percentage, passed, created_at').order('created_at', { ascending: false }).limit(5000);
      headers = ['id', 'quiz_id', 'user_id', 'score', 'total', 'percentage', 'passed', 'created_at'];
      rows = data || [];
    } else {
      return errorRedirect(res, '/admin/tools', 'Unknown export type.');
    }

    const csvLines = [headers.join(',')].concat(
      rows.map((r) => headers.map((h) => csvEscape(r[h])).join(','))
    );
    await settingsService.logActivity({ userId: req.user.id, action: `export_${type}`, entity: 'tools' });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="studyhub-${type}-${Date.now()}.csv"`);
    return res.send(csvLines.join('\n'));
  } catch (err) {
    next(err);
  }
});

// Optional Add-on: Bulk ZIP export of uploaded resource metadata & stored files
router.get('/tools/export-zip', async (req, res, next) => {
  try {
    const admin = getSupabaseAdmin();
    const ids = parseIds(req.query.ids);
    let query = admin.from('resources').select('id, title, slug, category, course_code, file_path, file_url').limit(50);
    if (ids.length > 0) query = query.in('id', ids);
    const { data: items } = await query;

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="studyhub-backup-${Date.now()}.zip"`);

    const archive = archiver('zip', { zlib: { level: 6 } });
    archive.pipe(res);
    archive.append(JSON.stringify(items || [], null, 2), { name: 'resources-manifest.json' });

    for (const item of items || []) {
      if (item.file_path) {
        try {
          const { data: blob } = await admin.storage.from(env.SUPABASE_STORAGE_BUCKET).download(item.file_path);
          if (blob) {
            const buf = Buffer.from(await blob.arrayBuffer());
            const ext = item.file_path.includes('.') ? item.file_path.slice(item.file_path.lastIndexOf('.')) : '.bin';
            archive.append(buf, { name: `files/${item.slug}${ext}` });
          }
        } catch {
          // Skip missing storage objects gracefully
        }
      }
    }

    await archive.finalize();
    await settingsService.logActivity({ userId: req.user.id, action: 'export_zip', entity: 'tools', details: { count: (items || []).length } });
  } catch (err) {
    next(err);
  }
});

module.exports = router;

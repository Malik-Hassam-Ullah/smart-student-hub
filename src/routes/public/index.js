const express = require('express');
const multer = require('multer');
const { z } = require('zod');
const { env } = require('../../config/env');
const { MAX_UPLOAD_BYTES } = require('../../config/constants');
const { getSupabaseAnon, getSupabaseAdmin } = require('../../config/supabase');
const { verifyCsrf } = require('../../middleware/csrf');
const { authLimiter, formSubmitLimiter } = require('../../middleware/rateLimit');
const { requireAuth, requireGuest, setAuthCookies, clearAuthCookies } = require('../../middleware/auth');
const resourceService = require('../../services/resources');
const quizService = require('../../services/quizzes');
const postService = require('../../services/posts');
const commentService = require('../../services/comments');
const mediaService = require('../../services/media');
const settingsService = require('../../services/settings');
const seoService = require('../../services/seo');
const upgradesService = require('../../services/upgrades');
const { sanitizePlainText, extractYouTubeId } = require('../../utils/sanitize');
const { sendMailSafe } = require('../../utils/mailer');
const { hasUrduScript } = require('../../utils/i18n');

const router = express.Router();
const avatarUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: Math.min(5 * 1024 * 1024, MAX_UPLOAD_BYTES) } });

function canonicalOf(req) {
  const pathOnly = req.originalUrl.split('?')[0];
  return `${env.APP_URL}${pathOnly}`;
}

// Language switcher (EN / UR)
router.get('/lang/:code', (req, res) => {
  const code = req.params.code === 'ur' ? 'ur' : 'en';
  res.cookie('sh_lang', code, {
    httpOnly: false,
    sameSite: 'lax',
    secure: env.COOKIE_SECURE,
    maxAge: 365 * 24 * 60 * 60 * 1000,
    path: '/',
  });
  const ref = req.get('Referer');
  if (ref) {
    try {
      const url = new URL(ref);
      if (url.origin === new URL(env.APP_URL).origin) return res.redirect(url.href);
    } catch {
      // Invalid referrer. Use the home page.
    }
  }
  return res.redirect('/');
});

// SEO & PWA files
router.get('/sitemap.xml', async (req, res, next) => {
  try {
    const xml = await seoService.generateSitemapXml(env.APP_URL);
    res.set('Content-Type', 'application/xml; charset=utf-8');
    res.set('Cache-Control', 'public, max-age=600');
    return res.send(xml);
  } catch (err) {
    next(err);
  }
});

router.get('/robots.txt', (req, res) => {
  res.type('text/plain');
  res.send(
    [
      'User-agent: *',
      'Allow: /',
      'Disallow: /admin',
      'Disallow: /api/',
      'Disallow: /profile',
      `Sitemap: ${env.APP_URL}/sitemap.xml`,
    ].join('\n')
  );
});

router.get('/manifest.json', async (req, res) => {
  const settings = await settingsService.getAllSettings();
  const siteName = settings?.general?.site_name || 'Study Hub';
  res.json({
    name: siteName,
    short_name: siteName.slice(0, 14),
    description: settings?.general?.tagline || 'Free University Study Resources & Quizzes',
    start_url: '/',
    display: 'standalone',
    background_color: '#f8fafc',
    theme_color: settings?.appearance?.primary_color || '#0f52ba',
    icons: [
      {
        src: settings?.appearance?.favicon_url || '/img/icon-192.svg',
        sizes: '192x192',
        type: 'image/svg+xml',
      },
    ],
  });
});

router.get('/offline', (req, res) => {
  res.render('public/offline', {
    title: 'Offline',
    metaDescription: 'You appear to be offline.',
  });
});

// Home Page
router.get('/', async (req, res, next) => {
  try {
    const [latestResources, featuredQuizzes, latestPosts, recentComments, announcements, trendingCodes] = await Promise.all([
      resourceService.listResources({ status: 'published', page: 1, limit: 6 }).catch(() => ({ items: [] })),
      quizService.listQuizzes({ status: 'published', page: 1, limit: 4 }).catch(() => ({ items: [] })),
      postService.listPosts({ status: 'published', page: 1, limit: 3 }).catch(() => ({ items: [] })),
      commentService.listRecentApprovedComments(6).catch(() => []),
      upgradesService.listActiveAnnouncements().catch(() => []),
      resourceService.getTrendingCourseCodes(8).catch(() => []),
    ]);

    const settings = res.locals.siteSettings;
    res.render('public/home', {
      title: settings?.seo?.default_title || settings?.general?.site_name || 'Study Hub',
      metaDescription: settings?.seo?.default_description || '',
      canonicalUrl: canonicalOf(req),
      categories: res.locals.resourceCategories,
      latestResources: latestResources.items || [],
      featuredQuizzes: featuredQuizzes.items || [],
      latestPosts: latestPosts.items || [],
      recentComments: recentComments || [],
      programs: res.locals.allPrograms,
      announcements: announcements || [],
      trendingCodes: trendingCodes || [],
      flash: req.query.msg || '',
    });
  } catch (err) {
    next(err);
  }
});

// Resources Listing
router.get('/resources', (req, res) => res.redirect('/resources/all'));

router.get('/resources/:category', async (req, res, next) => {
  try {
    const catSlug = req.params.category;
    const isAll = catSlug === 'all';
    const categoryInfo = isAll
      ? { slug: 'all', name: 'All Study Resources', name_ur: 'تمام تعلیمی مواد', description: 'Browse all solved assignments, books, past papers, lectures, and guides.' }
      : res.locals.resourceCategories.find(cat => cat.slug === catSlug);

    if (!categoryInfo) {
      return res.status(404).render('public/404', { title: 'Category Not Found' });
    }

    const settings = res.locals.siteSettings;
    const perPage = Number(settings?.reading?.items_per_page) || 12;
    const filters = {
      category: isAll ? '' : catSlug,
      program_id: req.query.program || '',
      course_code: req.query.code || '',
      semester: req.query.semester || '',
      format: req.query.format || '',
      medium: req.query.medium || '',
      q: req.query.q || '',
      sort: req.query.sort === 'downloads' ? 'downloads' : 'newest',
      page: Math.max(1, Number(req.query.page) || 1),
      limit: perPage,
    };

    const [listing, programs, semesters] = await Promise.all([
      resourceService.listResources(filters),
      settingsService.getPrograms(),
      resourceService.getDistinctSemesters(),
    ]);

    const breadcrumbLd = seoService.buildBreadcrumbLd([
      { name: 'Home', url: '/' },
      { name: categoryInfo.name, url: `/resources/${catSlug}` },
    ]);

    res.render('public/resources-list', {
      title: `${categoryInfo.name} — ${settings?.general?.site_name || 'Study Hub'}`,
      metaDescription: categoryInfo.description,
      canonicalUrl: canonicalOf(req),
      structuredData: [breadcrumbLd],
      categoryInfo,
      categories: res.locals.resourceCategories,
      programs,
      semesters,
      filters,
      listing,
    });
  } catch (err) {
    next(err);
  }
});

// Resource Detail Page
router.get('/resource/:slug', async (req, res, next) => {
  try {
    const canPreview = Boolean(req.user && ['admin', 'editor'].includes(req.user.role));
    const resource = await resourceService.getResourceBySlug(req.params.slug, canPreview);
    if (!resource) {
      return res.status(404).render('public/404', { title: 'Resource Not Found' });
    }

    if (resource.status === 'published') {
      resourceService.incrementView(resource.id).catch(() => { });
    }

    const [related, commentsData, bookmarked] = await Promise.all([
      resourceService.getRelatedResources(resource, 4),
      commentService.listComments({ parentType: 'resource', parentId: resource.id, status: 'approved', limit: 30 }),
      req.user ? upgradesService.isBookmarked(req.user.id, 'resource', resource.id) : false,
    ]);

    const categoryInfo = res.locals.resourceCategories.find(cat => cat.slug === resource.category) || { slug: resource.category, name: resource.category };
    const youtubeId = extractYouTubeId(resource.video_url);
    const settings = res.locals.siteSettings;
    const siteName = settings?.general?.site_name || 'Study Hub';

    const breadcrumbLd = seoService.buildBreadcrumbLd([
      { name: 'Home', url: '/' },
      { name: categoryInfo.name, url: `/resources/${categoryInfo.slug}` },
      { name: resource.title, url: `/resource/${resource.slug}` },
    ]);
    const resourceLd = seoService.buildResourceLd(resource, siteName);

    res.render('public/resource-detail', {
      title: `${resource.title} — ${siteName}`,
      metaDescription: sanitizePlainText(resource.description || '').slice(0, 155) || `${resource.title} (${resource.course_code || ''}) free download on ${siteName}.`,
      ogImage: resource.thumbnail_url || settings?.seo?.og_image || '',
      canonicalUrl: canonicalOf(req),
      structuredData: [breadcrumbLd, resourceLd],
      resource,
      categoryInfo,
      youtubeId,
      related,
      comments: commentsData.items || [],
      bookmarked,
      isUrdu: hasUrduScript(resource.description) || hasUrduScript(resource.title),
      flash: req.query.msg || '',
    });
  } catch (err) {
    next(err);
  }
});

// Optional Add-on: Download-by-link tracking page with 5s countdown
router.get('/download/:slug', async (req, res, next) => {
  try {
    const resource = await resourceService.getResourceBySlug(req.params.slug, false);
    if (!resource) {
      return res.status(404).render('public/404', { title: 'File Not Found' });
    }
    const targetUrl = resource.file_url || resource.video_url || '';
    if (!targetUrl) {
      return res.status(404).render('public/error', {
        title: 'No Download Link',
        statusCode: 404,
        message: 'This resource does not have an attached download file.',
      });
    }

    if (req.query.go === '1') {
      await resourceService.incrementDownload(resource.id);
      return res.redirect(targetUrl);
    }

    res.render('public/download', {
      title: `Downloading ${resource.title}`,
      metaDescription: `Preparing your download for ${resource.title}.`,
      canonicalUrl: canonicalOf(req),
      resource,
      targetUrl,
    });
  } catch (err) {
    next(err);
  }
});

// Quizzes List
router.get('/quizzes', async (req, res, next) => {
  try {
    const settings = res.locals.siteSettings;
    const perPage = Number(settings?.reading?.quiz_per_page) || 12;
    const filters = {
      q: req.query.q || '',
      program_id: req.query.program || '',
      page: Math.max(1, Number(req.query.page) || 1),
      limit: perPage,
    };

    const [listing, programs] = await Promise.all([
      quizService.listQuizzes(filters),
      settingsService.getPrograms(),
    ]);

    res.render('public/quizzes-list', {
      title: `Past Solved Workshop Quizzes — ${settings?.general?.site_name || 'Study Hub'}`,
      metaDescription: 'Attempt solved workshop MCQs and online quizzes for B.Ed, ADE, BA, BS, and Master courses with instant results and explanations.',
      canonicalUrl: canonicalOf(req),
      listing,
      programs,
      filters,
    });
  } catch (err) {
    next(err);
  }
});

// Quiz Attempt Page (NEVER sends correct answers or explanations!)
router.get('/quiz/:slug', async (req, res, next) => {
  try {
    const canPreview = Boolean(req.user && ['admin', 'editor'].includes(req.user.role));
    const quiz = await quizService.getQuizBySlug(req.params.slug, canPreview);
    if (!quiz) {
      return res.status(404).render('public/404', { title: 'Quiz Not Found' });
    }

    const [questions, leaderboard, bookmarked] = await Promise.all([
      quizService.getQuestionsForAttempt(quiz.id),
      quizService.getLeaderboard(quiz.id, 10),
      req.user ? upgradesService.isBookmarked(req.user.id, 'quiz', quiz.id) : false,
    ]);

    const settings = res.locals.siteSettings;
    res.render('public/quiz-attempt', {
      title: `${quiz.title} — ${settings?.general?.site_name || 'Study Hub'}`,
      metaDescription: sanitizePlainText(quiz.description || '').slice(0, 155) || `Attempt ${quiz.title} online workshop quiz.`,
      canonicalUrl: canonicalOf(req),
      quiz,
      questions,
      leaderboard,
      bookmarked,
    });
  } catch (err) {
    next(err);
  }
});

// Non-JS fallback submit for quiz
router.post('/quiz/:slug/submit', formSubmitLimiter, verifyCsrf, async (req, res, next) => {
  try {
    const quiz = await quizService.getQuizBySlug(req.params.slug, false);
    if (!quiz) return res.status(404).render('public/404', { title: 'Quiz Not Found' });

    const answersMap = {};
    for (const [k, v] of Object.entries(req.body || {})) {
      if (k.startsWith('q_')) {
        answersMap[k.slice(2)] = String(v);
      }
    }
    const result = await quizService.gradeAndSaveAttempt({
      quizId: quiz.id,
      answersMap,
      timeTakenSec: Number(req.body.time_taken_sec || 0),
      userId: req.user?.id || null,
    });
    const leaderboard = await quizService.getLeaderboard(quiz.id, 10);

    res.render('public/quiz-result', {
      title: `Result: ${quiz.title}`,
      metaDescription: `Quiz result for ${quiz.title}`,
      result,
      leaderboard,
    });
  } catch (err) {
    next(err);
  }
});

// Blog List & Detail
router.get('/blog', async (req, res, next) => {
  try {
    const settings = res.locals.siteSettings;
    const perPage = Number(settings?.reading?.blog_per_page) || 9;
    const filters = {
      category_id: req.query.category || '',
      tag: req.query.tag || '',
      q: req.query.q || '',
      page: Math.max(1, Number(req.query.page) || 1),
      limit: perPage,
    };
    const [listing, blogCategories] = await Promise.all([
      postService.listPosts(filters),
      settingsService.getCategories('blog'),
    ]);

    res.render('public/blog-list', {
      title: `Blog & Study Guides — ${settings?.general?.site_name || 'Study Hub'}`,
      metaDescription: 'Read exam tips, assignment formatting tutorials, workshop updates, and study guides.',
      canonicalUrl: canonicalOf(req),
      listing,
      blogCategories,
      filters,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/blog/:slug', async (req, res, next) => {
  try {
    const canPreview = Boolean(req.user && ['admin', 'editor'].includes(req.user.role));
    const post = await postService.getPostBySlug(req.params.slug, canPreview);
    if (!post) return res.status(404).render('public/404', { title: 'Post Not Found' });

    const [related, commentsData] = await Promise.all([
      postService.getRelatedPosts(post, 3),
      commentService.listComments({ parentType: 'post', parentId: post.id, status: 'approved', limit: 30 }),
    ]);

    const settings = res.locals.siteSettings;
    const siteName = settings?.general?.site_name || 'Study Hub';
    const articleLd = seoService.buildArticleLd(post, siteName);
    const breadcrumbLd = seoService.buildBreadcrumbLd([
      { name: 'Home', url: '/' },
      { name: 'Blog', url: '/blog' },
      { name: post.title, url: `/blog/${post.slug}` },
    ]);

    res.render('public/blog-detail', {
      title: post.meta_title || `${post.title} — ${siteName}`,
      metaDescription: post.meta_description || post.excerpt || sanitizePlainText(post.content).slice(0, 155),
      ogImage: post.cover_url || settings?.seo?.og_image || '',
      canonicalUrl: canonicalOf(req),
      structuredData: [breadcrumbLd, articleLd],
      post,
      related,
      comments: commentsData.items || [],
      isUrdu: hasUrduScript(post.content) || hasUrduScript(post.title),
      flash: req.query.msg || '',
    });
  } catch (err) {
    next(err);
  }
});

// Global Search
router.get('/search', async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim();
    let results = { resources: [], quizzes: [], posts: [] };
    if (q) {
      const [resources, quizzes, posts] = await Promise.all([
        resourceService.listResources({ q, status: 'published', page: 1, limit: 12 }),
        quizService.listQuizzes({ q, status: 'published', page: 1, limit: 8 }),
        postService.listPosts({ q, status: 'published', page: 1, limit: 6 }),
      ]);
      results = {
        resources: resources.items || [],
        quizzes: quizzes.items || [],
        posts: posts.items || [],
      };
      const totalHits = results.resources.length + results.quizzes.length + results.posts.length;
      upgradesService.logSearchQuery(q, totalHits).catch(() => { });
    }

    res.render('public/search', {
      title: q ? `Search: ${q} — ${res.locals.siteSettings?.general?.site_name || 'Study Hub'}` : 'Search Study Hub',
      metaDescription: 'Search solved assignments, books, past papers, workshop quizzes, and blog guides.',
      canonicalUrl: canonicalOf(req),
      q,
      results,
    });
  } catch (err) {
    next(err);
  }
});

// Unified Course Code Hub (/course/:code)
router.get('/course/:code', async (req, res, next) => {
  try {
    const hub = await resourceService.getCourseHubData(req.params.code);
    const settings = res.locals.siteSettings;
    const siteName = settings?.general?.site_name || 'Study Hub';
    const faqs = [
      {
        q: `Where can I download solved assignments for course code ${hub.code}?`,
        a: `You can download free PDF, MS Word, and handwritten solved assignments for course code ${hub.code} directly from this ${siteName} course hub.`,
      },
      {
        q: `Are ${hub.code} workshop quizzes available for practice?`,
        a: `Yes, attempt ${hub.code} solved workshop MCQs online in Exam Mode or Flashcard Mode with instant answers and explanations.`,
      },
    ];
    const courseLd = seoService.buildCourseHubLd(hub.code, siteName);
    const faqLd = seoService.buildFaqLd(faqs);
    const breadcrumbLd = seoService.buildBreadcrumbLd([
      { name: 'Home', url: '/' },
      { name: `Course ${hub.code}`, url: `/course/${encodeURIComponent(hub.code)}` },
    ]);

    res.render('public/course-hub', {
      title: `Course ${hub.code} — Solved Assignments, Books, Past Papers & Quizzes — ${siteName}`,
      metaDescription: `Download free solved assignments, key books, past papers, lesson plans, and practice workshop quizzes for course code ${hub.code}.`,
      canonicalUrl: canonicalOf(req),
      structuredData: [breadcrumbLd, courseLd, faqLd],
      hub,
      categories: res.locals.resourceCategories,
      categoryMap: Object.fromEntries(res.locals.resourceCategories.map(cat => [cat.slug, cat])),
      faqs,
    });
  } catch (err) {
    next(err);
  }
});

// Program-Wise Degree Hub (/program/:slug)
router.get('/program/:slug', async (req, res, next) => {
  try {
    const programs = await settingsService.getPrograms();
    const program = programs.find((p) => p.slug === req.params.slug);
    if (!program) {
      return res.status(404).render('public/404', { title: 'Program Not Found' });
    }
    const [resListing, quizListing] = await Promise.all([
      resourceService.listResources({ program_id: program.id, status: 'published', page: 1, limit: 24, sort: 'downloads' }),
      quizService.listQuizzes({ program_id: program.id, status: 'published', page: 1, limit: 12 }),
    ]);

    const settings = res.locals.siteSettings;
    const siteName = settings?.general?.site_name || 'Study Hub';
    const breadcrumbLd = seoService.buildBreadcrumbLd([
      { name: 'Home', url: '/' },
      { name: program.name, url: `/program/${program.slug}` },
    ]);

    res.render('public/program-hub', {
      title: `${program.name} Study Material, Assignments & Quizzes — ${siteName}`,
      metaDescription: `Browse free solved assignments, books, past papers, and workshop quizzes for ${program.name}.`,
      canonicalUrl: canonicalOf(req),
      structuredData: [breadcrumbLd],
      program,
      programs,
      resources: resListing.items || [],
      quizzes: quizListing.items || [],
      categories: res.locals.resourceCategories,
    });
  } catch (err) {
    next(err);
  }
});

// Student Super-Tools
router.get('/tools/cover-page', async (req, res, next) => {
  try {
    const programs = await settingsService.getPrograms();
    const settings = res.locals.siteSettings;
    res.render('public/tool-cover-page', {
      title: `Assignment Cover Page Generator — ${settings?.general?.site_name || 'Study Hub'}`,
      metaDescription: 'Free printable A4 assignment cover page generator for Pakistani university students.',
      canonicalUrl: canonicalOf(req),
      programs,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/tools/gpa-calculator', (req, res) => {
  const settings = res.locals.siteSettings;
  res.render('public/tool-gpa-calculator', {
    title: `Marks & CGPA Calculator — ${settings?.general?.site_name || 'Study Hub'}`,
    metaDescription: 'Calculate AIOU assignment + final exam weighted percentage and semester CGPA.',
    canonicalUrl: canonicalOf(req),
  });
});

// Missing Resource Request & Upvote Board
router.get('/requests', async (req, res, next) => {
  try {
    const [listing, programs] = await Promise.all([
      upgradesService.listRequests({
        status: req.query.status || 'all',
        q: req.query.q || '',
        page: Math.max(1, Number(req.query.page) || 1),
      }),
      settingsService.getPrograms(),
    ]);
    const settings = res.locals.siteSettings;
    res.render('public/requests', {
      title: `Request Missing Course Material — ${settings?.general?.site_name || 'Study Hub'}`,
      metaDescription: 'Request solved assignments, books, past papers, or workshop quizzes and upvote existing student requests.',
      canonicalUrl: canonicalOf(req),
      listing,
      programs,
      categories: res.locals.resourceCategories,
      prefillCode: req.query.code || '',
      success: req.query.added === '1',
    });
  } catch (err) {
    next(err);
  }
});

// Static Pages (/about, /contact, /page/:slug)
router.get('/about', async (req, res, next) => {
  try {
    const page = await postService.getPageBySlug('about');
    res.render('public/static-page', {
      title: page?.meta_title || `About Us — ${res.locals.siteSettings?.general?.site_name || 'Study Hub'}`,
      metaDescription: page?.meta_description || 'Learn about Study Hub and our mission to help Pakistani university students.',
      canonicalUrl: canonicalOf(req),
      page: page || {
        title: 'About Study Hub',
        slug: 'about',
        content: '<p>Study Hub is a free educational resource platform built for open-university and distance-learning students across Pakistan. We organize solved assignments, key books, past papers, lesson plans, thesis material, and workshop quizzes in one fast, searchable place.</p>',
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/page/:slug', async (req, res, next) => {
  try {
    const page = await postService.getPageBySlug(req.params.slug);
    if (!page) return res.status(404).render('public/404', { title: 'Page Not Found' });
    res.render('public/static-page', {
      title: page.meta_title || `${page.title} — ${res.locals.siteSettings?.general?.site_name || 'Study Hub'}`,
      metaDescription: page.meta_description || '',
      canonicalUrl: canonicalOf(req),
      page,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/contact', (req, res) => {
  res.render('public/contact', {
    title: `Contact Us — ${res.locals.siteSettings?.general?.site_name || 'Study Hub'}`,
    metaDescription: 'Have a question or want to request a solved assignment or quiz? Contact Study Hub.',
    canonicalUrl: canonicalOf(req),
    success: req.query.sent === '1',
    error: '',
    formData: {},
  });
});

router.post('/contact', formSubmitLimiter, verifyCsrf, async (req, res, next) => {
  try {
    if (req.body._website) {
      return res.redirect('/contact?sent=1');
    }
    const schema = z.object({
      name: z.string().trim().min(2).max(120),
      email: z.string().trim().email(),
      subject: z.string().trim().min(2).max(160),
      message: z.string().trim().min(5).max(5000),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).render('public/contact', {
        title: 'Contact Us',
        metaDescription: 'Contact Study Hub',
        canonicalUrl: canonicalOf(req),
        success: false,
        error: parsed.error.issues[0]?.message || 'Please complete all fields accurately.',
        formData: req.body,
      });
    }

    const admin = getSupabaseAdmin();
    const row = {
      name: sanitizePlainText(parsed.data.name),
      email: parsed.data.email.toLowerCase(),
      subject: sanitizePlainText(parsed.data.subject),
      message: sanitizePlainText(parsed.data.message),
      is_read: false,
    };
    const { error } = await admin.from('contact_messages').insert(row);
    if (error) throw error;

    const notifyTo = env.ADMIN_NOTIFY_EMAIL || res.locals.siteSettings?.general?.email;
    if (notifyTo) {
      await sendMailSafe({
        to: notifyTo,
        subject: `[Study Hub Contact] ${row.subject}`,
        text: `From: ${row.name} <${row.email}>\n\n${row.message}`,
      });
    }

    return res.redirect('/contact?sent=1');
  } catch (err) {
    next(err);
  }
});

// Auth Pages
router.get('/login', requireGuest, (req, res) => {
  res.render('public/login', {
    title: 'Login — Study Hub',
    metaDescription: 'Sign in to your Study Hub student account.',
    error: '',
    notice: req.query.msg || '',
    nextUrl: req.query.next || '/',
  });
});

router.post('/login', authLimiter, verifyCsrf, async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const destination = req.body.next;
    const nextUrl = typeof destination === 'string' && /^\/(?![\/\\])/.test(destination) && !/[\r\n\t]/.test(destination)
      ? destination : '/';

    if (!email || !password) {
      return res.status(400).render('public/login', {
        title: 'Login',
        error: 'Email and password are required.',
        notice: '',
        nextUrl,
      });
    }

    const anon = getSupabaseAnon();
    const admin = getSupabaseAdmin();
    const { data, error } = await anon.auth.signInWithPassword({ email, password });
    if (error || !data?.session) {
      return res.status(401).render('public/login', {
        title: 'Login',
        error: error?.message || 'Invalid email or password.',
        notice: '',
        nextUrl,
      });
    }

    const { data: profile } = await admin
      .from('profiles')
      .select('role, is_active')
      .eq('id', data.user.id)
      .maybeSingle();

    if (profile && profile.is_active === false) {
      return res.status(403).render('public/login', {
        title: 'Login',
        error: 'This account has been disabled by an administrator.',
        notice: '',
        nextUrl,
      });
    }

    setAuthCookies(res, data.session);
    if (profile && ['admin', 'editor'].includes(profile.role) && nextUrl === '/') {
      return res.redirect('/admin');
    }
    return res.redirect(nextUrl);
  } catch (err) {
    next(err);
  }
});

router.get('/register', requireGuest, (req, res) => {
  const regEnabled = res.locals.siteSettings?.discussion?.registration_enabled !== false;
  res.render('public/register', {
    title: 'Create Account — Study Hub',
    metaDescription: 'Register a free student account on Study Hub.',
    error: '',
    success: '',
    regEnabled,
  });
});

router.post('/register', authLimiter, verifyCsrf, async (req, res, next) => {
  try {
    const regEnabled = res.locals.siteSettings?.discussion?.registration_enabled !== false;
    if (!regEnabled) {
      return res.status(403).render('public/register', {
        title: 'Register',
        error: 'Registration is currently disabled.',
        success: '',
        regEnabled: false,
      });
    }

    const schema = z.object({
      full_name: z.string().trim().min(2, 'Full name must be at least 2 characters.').max(100),
      email: z.string().trim().email('Please enter a valid email address.'),
      password: z
        .string()
        .min(8, 'Password must be at least 8 characters.')
        .regex(/[A-Za-z]/, 'Password must include a letter.')
        .regex(/[0-9]/, 'Password must include a number.'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).render('public/register', {
        title: 'Register',
        error: parsed.error.issues[0]?.message || 'Invalid registration details.',
        success: '',
        regEnabled: true,
      });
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

    if (error) {
      return res.status(400).render('public/register', {
        title: 'Register',
        error: error.message,
        success: '',
        regEnabled: true,
      });
    }

    if (data.session) {
      setAuthCookies(res, data.session);
      return res.redirect('/profile');
    }

    return res.render('public/register', {
      title: 'Register',
      error: '',
      success: 'Account created! Please check your email inbox to verify your email address before logging in.',
      regEnabled: true,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/logout', verifyCsrf, (req, res) => {
  clearAuthCookies(res);
  res.redirect('/login?msg=You+have+been+logged+out.');
});

router.get('/forgot-password', (req, res) => {
  res.render('public/forgot-password', {
    title: 'Forgot Password — Study Hub',
    error: '',
    success: '',
  });
});

router.post('/forgot-password', authLimiter, verifyCsrf, async (req, res, next) => {
  if (res.locals.localPreview) return res.status(400).render('public/forgot-password', {
    title: 'Forgot password', error: 'Email recovery is unavailable in local preview.', success: '',
  });
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!email) {
      return res.status(400).render('public/forgot-password', {
        title: 'Forgot Password',
        error: 'Please enter your email address.',
        success: '',
      });
    }
    const anon = getSupabaseAnon();
    await anon.auth.resetPasswordForEmail(email, {
      redirectTo: `${env.APP_URL}/reset-password`,
    });
    return res.render('public/forgot-password', {
      title: 'Forgot Password',
      error: '',
      success: 'If an account matches that email, a password reset link has been sent.',
    });
  } catch (err) {
    next(err);
  }
});

router.get('/reset-password', (req, res) => {
  res.render('public/reset-password', {
    title: 'Reset Password — Study Hub',
    error: '',
    success: '',
  });
});

router.post('/reset-password', authLimiter, verifyCsrf, async (req, res, next) => {
  try {
    const password = String(req.body.password || '');
    const accessToken = req.body.access_token || req.cookies?.sh_access_token || '';
    if (password.length < 8) {
      return res.status(400).render('public/reset-password', {
        title: 'Reset Password',
        error: 'Password must be at least 8 characters.',
        success: '',
      });
    }

    const admin = getSupabaseAdmin();
    const anon = getSupabaseAnon();
    let userId = req.user?.id || null;
    if (!userId && accessToken) {
      const { data } = await anon.auth.getUser(accessToken);
      userId = data?.user?.id || null;
    }

    if (!userId) {
      return res.status(400).render('public/reset-password', {
        title: 'Reset Password',
        error: 'Reset link is missing or expired. Please request a new password reset email.',
        success: '',
      });
    }

    const { error } = await admin.auth.admin.updateUserById(userId, { password });
    if (error) {
      return res.status(400).render('public/reset-password', {
        title: 'Reset Password',
        error: error.message,
        success: '',
      });
    }

    return res.render('public/reset-password', {
      title: 'Reset Password',
      error: '',
      success: 'Your password has been updated. You may now log in.',
    });
  } catch (err) {
    next(err);
  }
});

router.get('/auth/callback', (req, res) => {
  res.redirect('/login?msg=Email+verified!+You+can+now+sign+in.');
});

// Profile Page
router.get('/profile', requireAuth, async (req, res, next) => {
  try {
    const [attempts, bookmarks] = await Promise.all([
      quizService.getUserAttempts(req.user.id),
      upgradesService.listUserBookmarks(req.user.id),
    ]);
    const bestScoresMap = new Map();
    for (const a of attempts) {
      if (!a.quiz) continue;
      const prev = bestScoresMap.get(a.quiz.id);
      if (!prev || Number(a.percentage) > Number(prev.percentage)) {
        bestScoresMap.set(a.quiz.id, a);
      }
    }

    res.render('public/profile', {
      title: `My Profile — ${res.locals.siteSettings?.general?.site_name || 'Study Hub'}`,
      attempts,
      bestScores: Array.from(bestScoresMap.values()),
      bookmarks,
      success: req.query.saved === '1' ? 'Profile updated successfully.' : '',
      error: req.query.err || '',
    });
  } catch (err) {
    next(err);
  }
});

router.post('/profile', requireAuth, avatarUpload.single('avatar_file'), verifyCsrf, async (req, res, next) => {
  try {
    const admin = getSupabaseAdmin();
    const fullName = sanitizePlainText(req.body.full_name || req.user.full_name);
    let avatarUrl = (req.body.avatar_url || req.user.avatar_url || '').trim();

    if (req.file) {
      const uploaded = await mediaService.uploadToStorage(req.file, req.user.id, 'avatars');
      avatarUrl = uploaded.url;
    }

    const { error } = await admin
      .from('profiles')
      .update({ full_name: fullName, avatar_url: avatarUrl })
      .eq('id', req.user.id);
    if (error) throw error;

    const newPassword = String(req.body.new_password || '');
    if (newPassword) {
      if (newPassword.length < 8) {
        return res.redirect('/profile?err=' + encodeURIComponent('New password must be at least 8 characters.'));
      }
      const { error: pwErr } = await admin.auth.admin.updateUserById(req.user.id, { password: newPassword });
      if (pwErr) {
        return res.redirect('/profile?err=' + encodeURIComponent(pwErr.message));
      }
    }

    return res.redirect('/profile?saved=1');
  } catch (err) {
    next(err);
  }
});

module.exports = router;

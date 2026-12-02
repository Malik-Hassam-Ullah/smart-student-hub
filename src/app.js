const path = require('path');
const express = require('express');
const helmet = require('helmet');
const compression = require('compression');
const morgan = require('morgan');
const cookieParser = require('cookie-parser');

const { env } = require('./config/env');
const { RESOURCE_CATEGORIES } = require('./config/constants');
const { csrfTokenMiddleware } = require('./middleware/csrf');
const { generalLimiter } = require('./middleware/rateLimit');
const { attachUser } = require('./middleware/auth');
const { notFoundHandler, errorHandler } = require('./middleware/errors');
const settingsService = require('./services/settings');
const upgradesService = require('./services/upgrades');
const { getTranslator, hasUrduScript } = require('./utils/i18n');
const { extractYouTubeId, sanitizePlainText } = require('./utils/sanitize');

const apiRouter = require('./routes/api');
const adminRouter = require('./routes/admin');
const publicRouter = require('./routes/public');

function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, 'views'));

  // Security headers with CSP allowing Google Fonts, Quill CDN, YouTube embeds, and Supabase Storage
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'", 'https://cdn.quilljs.com', 'https://cdn.jsdelivr.net'],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com', 'https://cdn.quilljs.com', 'https://cdn.jsdelivr.net'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
          imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
          frameSrc: ["'self'", 'https://www.youtube.com', 'https://www.youtube-nocookie.com', 'https://player.vimeo.com', 'https://docs.google.com', 'https://*.supabase.co'],
          connectSrc: ["'self'", 'https://*.supabase.co'],
        },
      },
      crossOriginEmbedderPolicy: false,
    })
  );

  app.use(compression());
  if (env.NODE_ENV !== 'test') {
    app.use(morgan(env.NODE_ENV === 'production' ? 'combined' : 'dev'));
  }

  app.use(cookieParser(env.SESSION_SECRET));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));
  app.use(express.json({ limit: '2mb' }));

  // Healthcheck for Render / Railway
  app.get('/healthz', (req, res) => res.status(200).json({ ok: true }));

  // Static files with caching headers
  app.use(
    express.static(path.join(__dirname, 'public'), {
      maxAge: env.NODE_ENV === 'production' ? '7d' : 0,
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('sw.js')) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    })
  );

  app.use(generalLimiter);
  app.use(csrfTokenMiddleware);
  app.use(attachUser);

  // Populate shared view locals for all EJS templates
  app.use(async (req, res, next) => {
    const lang = req.cookies?.sh_lang === 'ur' ? 'ur' : 'en';
    res.locals.lang = lang;
    res.locals.t = getTranslator(lang);
    res.locals.appUrl = env.APP_URL;
    res.locals.currentPath = req.path;
    res.locals.currentUrl = req.originalUrl;
    res.locals.resourceCategories = RESOURCE_CATEGORIES;
    res.locals.hasUrduScript = hasUrduScript;
    res.locals.extractYouTubeId = extractYouTubeId;
    res.locals.sanitizePlainText = sanitizePlainText;
    res.locals.isAdminLayout = false;
    res.locals.adminEditUrl = '';
    res.locals.structuredData = [];
    res.locals.ogImage = '';
    res.locals.canonicalUrl = `${env.APP_URL}${req.path}`;
    res.locals.formatDate = (d) => {
      if (!d) return '';
      try {
        return new Date(d).toLocaleDateString('en-PK', { year: 'numeric', month: 'short', day: 'numeric' });
      } catch {
        return String(d);
      }
    };

    try {
      const [siteSettings, siteMenus, allPrograms, sidebarData] = await Promise.all([
        settingsService.getAllSettings(),
        settingsService.getMenus(),
        settingsService.getPrograms(),
        req.path.startsWith('/admin') || req.path.startsWith('/api')
          ? Promise.resolve(null)
          : upgradesService.getSidebarWidgetsData(),
      ]);
      res.locals.siteSettings = siteSettings;
      res.locals.siteMenus = siteMenus;
      res.locals.allPrograms = allPrograms || [];
      res.locals.sidebarData = sidebarData || { popularResources: [], categoryCounts: {}, recentComments: [], recentPosts: [] };
    } catch {
      res.locals.siteSettings = settingsService.DEFAULT_SETTINGS;
      res.locals.siteMenus = settingsService.DEFAULT_MENUS;
      res.locals.allPrograms = [];
      res.locals.sidebarData = { popularResources: [], categoryCounts: {}, recentComments: [], recentPosts: [] };
    }
    next();
  });

  // Maintenance mode check (admins/editors & auth/admin paths bypass)
  app.use((req, res, next) => {
    const maintenance = res.locals.siteSettings?.scripts?.maintenance_mode;
    if (!maintenance) return next();

    const isStaff = req.user && ['admin', 'editor'].includes(req.user.role);
    const allowedPrefix = ['/admin', '/login', '/logout', '/api/auth', '/api/health', '/healthz'];
    if (isStaff || allowedPrefix.some((p) => req.path.startsWith(p))) {
      return next();
    }

    return res.status(503).render('public/maintenance', {
      title: 'Scheduled Maintenance',
      message: res.locals.siteSettings?.scripts?.maintenance_message || 'We will be back shortly.',
    });
  });

  app.use('/api', apiRouter);
  app.use('/admin', adminRouter);
  app.use('/', publicRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };

function notFoundHandler(req, res) {
  if (req.originalUrl.startsWith('/api/')) {
    return res.status(404).json({ ok: false, data: null, error: 'Endpoint not found.' });
  }
  return res.status(404).render('public/404', {
    title: 'Page Not Found (404)',
    metaDescription: 'The page you requested could not be found.',
  });
}

function errorHandler(err, req, res, _next) {
  if (/fetch failed|Supabase is not configured/i.test(err.message || '')) {
    const message = 'The study database is unavailable. Please try again later.';
    console.error('Database connection failed:', err.message);
    if (req.originalUrl.startsWith('/api/')) {
      return res.status(503).json({ ok: false, data: null, error: message });
    }
    return res.status(503).render('public/error', {
      title: 'Service temporarily unavailable', statusCode: 503, message,
    });
  }
  const status = Number(err.status || err.statusCode || 500);
  const message =
    status >= 500 && process.env.NODE_ENV === 'production'
      ? 'An unexpected server error occurred. Please try again shortly.'
      : err.message || 'Server error';

  if (status >= 500) {
    console.error(`[ERROR ${status}] ${req.method} ${req.originalUrl}:`, err);
  }

  if (req.originalUrl.startsWith('/api/')) {
    return res.status(status).json({
      ok: false,
      data: null,
      error: message,
    });
  }

  return res.status(status).render('public/500', {
    title: `Error ${status}`,
    statusCode: status,
    message,
  });
}

module.exports = { notFoundHandler, errorHandler };

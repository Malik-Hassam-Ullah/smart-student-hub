const crypto = require('crypto');
const { env } = require('../config/env');

const CSRF_COOKIE_NAME = 'sh_csrf';

function signToken(nonce) {
  const hmac = crypto.createHmac('sha256', env.CSRF_SECRET).update(nonce).digest('hex');
  return `${nonce}.${hmac}`;
}

function isValidSignedToken(token) {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [nonce, sig] = parts;
  if (!nonce || !sig) return false;
  const expected = crypto.createHmac('sha256', env.CSRF_SECRET).update(nonce).digest('hex');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Ensures a valid signed CSRF cookie exists and populates res.locals.csrfToken.
 */
function csrfTokenMiddleware(req, res, next) {
  let token = req.cookies?.[CSRF_COOKIE_NAME];
  if (!isValidSignedToken(token)) {
    const nonce = crypto.randomBytes(24).toString('hex');
    token = signToken(nonce);
    res.cookie(CSRF_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: env.COOKIE_SECURE,
      path: '/',
      maxAge: 24 * 60 * 60 * 1000,
    });
  }
  req.csrfTokenValue = token;
  res.locals.csrfToken = token;
  next();
}

/**
 * Verifies CSRF token on state-changing requests (POST, PUT, PATCH, DELETE).
 */
function verifyCsrf(req, res, next) {
  const method = req.method.toUpperCase();
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    return next();
  }

  const cookieToken = req.cookies?.[CSRF_COOKIE_NAME];
  const submittedToken =
    req.headers['x-csrf-token'] ||
    req.headers['csrf-token'] ||
    (req.body && req.body._csrf) ||
    req.query?._csrf;

  if (
    !cookieToken ||
    !submittedToken ||
    !isValidSignedToken(cookieToken) ||
    cookieToken !== submittedToken
  ) {
    if (req.originalUrl.startsWith('/api/') || req.accepts('json') === 'json' && !req.accepts('html')) {
      return res.status(403).json({
        ok: false,
        data: null,
        error: 'Invalid or missing CSRF token. Please refresh the page and try again.',
      });
    }
    return res.status(403).render('public/error', {
      title: 'Security Check Failed (403)',
      statusCode: 403,
      message: 'Your session security token expired or did not match. Please go back, refresh the page, and submit again.',
    });
  }
  return next();
}

module.exports = {
  CSRF_COOKIE_NAME,
  csrfTokenMiddleware,
  verifyCsrf,
};

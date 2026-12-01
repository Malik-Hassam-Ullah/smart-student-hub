const rateLimit = require('express-rate-limit');
const { env } = require('../config/env');

function makeLimiter({ windowMs, max, message }) {
  return rateLimit({
    windowMs,
    max: env.NODE_ENV === 'test' ? Math.max(max, 1000) : max,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
      if (req.originalUrl.startsWith('/api/') || req.xhr) {
        return res.status(429).json({ ok: false, data: null, error: message });
      }
      return res.status(429).render('public/error', {
        title: 'Too Many Requests',
        statusCode: 429,
        message,
      });
    },
  });
}

const generalLimiter = makeLimiter({
  windowMs: 15 * 60 * 1000,
  max: 600,
  message: 'Too many requests from this IP. Please slow down and try again shortly.',
});

const authLimiter = makeLimiter({
  windowMs: 15 * 60 * 1000,
  max: 25,
  message: 'Too many authentication attempts. Please wait 15 minutes before trying again.',
});

const formSubmitLimiter = makeLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: 'Submission rate limit reached. Please wait a few minutes before submitting again.',
});

module.exports = {
  generalLimiter,
  authLimiter,
  formSubmitLimiter,
};

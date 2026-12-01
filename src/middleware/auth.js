const { env, isSupabaseConfigured } = require('../config/env');
const { getSupabaseAnon, getSupabaseAdmin } = require('../config/supabase');

const ACCESS_COOKIE = 'sh_access_token';
const REFRESH_COOKIE = 'sh_refresh_token';

function setAuthCookies(res, session) {
  if (!session) return;
  const baseOpts = {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.COOKIE_SECURE,
    path: '/',
  };
  if (session.access_token) {
    res.cookie(ACCESS_COOKIE, session.access_token, {
      ...baseOpts,
      maxAge: (session.expires_in || 3600) * 1000,
    });
  }
  if (session.refresh_token) {
    res.cookie(REFRESH_COOKIE, session.refresh_token, {
      ...baseOpts,
      maxAge: 30 * 24 * 60 * 60 * 1000,
    });
  }
}

function clearAuthCookies(res) {
  res.clearCookie(ACCESS_COOKIE, { path: '/' });
  res.clearCookie(REFRESH_COOKIE, { path: '/' });
}

/**
 * Loads the authenticated user from Supabase Auth cookies if present.
 * Never fails hard on public routes; sets req.user = null for guests.
 */
async function attachUser(req, res, next) {
  req.user = null;
  res.locals.currentUser = null;

  if (!isSupabaseConfigured() && !process.env.USE_MOCK_SUPABASE) {
    return next();
  }

  const accessToken = req.cookies?.[ACCESS_COOKIE];
  const refreshToken = req.cookies?.[REFRESH_COOKIE];

  if (!accessToken && !refreshToken) {
    return next();
  }

  try {
    const anon = getSupabaseAnon();
    const admin = getSupabaseAdmin();

    let authUser = null;
    if (accessToken) {
      const { data, error } = await anon.auth.getUser(accessToken);
      if (!error && data?.user) {
        authUser = data.user;
      }
    }

    if (!authUser && refreshToken) {
      const { data, error } = await anon.auth.refreshSession({ refresh_token: refreshToken });
      if (!error && data?.session?.user) {
        authUser = data.session.user;
        setAuthCookies(res, data.session);
      } else {
        clearAuthCookies(res);
      }
    }

    if (authUser) {
      const { data: profile } = await admin
        .from('profiles')
        .select('id, email, full_name, avatar_url, role, is_active, created_at')
        .eq('id', authUser.id)
        .maybeSingle();

      if (profile && profile.is_active === false) {
        clearAuthCookies(res);
        return next();
      }

      req.user = profile || {
        id: authUser.id,
        email: authUser.email,
        full_name: authUser.user_metadata?.full_name || authUser.email?.split('@')[0] || 'Student',
        avatar_url: authUser.user_metadata?.avatar_url || '',
        role: 'student',
        is_active: true,
      };
      res.locals.currentUser = req.user;
    }
  } catch (err) {
    // Graceful fallback if auth lookup transiently fails
    if (env.NODE_ENV === 'development') {
      console.warn('[auth] attachUser warning:', err.message);
    }
  }

  return next();
}

function requireAuth(req, res, next) {
  if (req.user) return next();
  if (req.originalUrl.startsWith('/api/')) {
    return res.status(401).json({ ok: false, data: null, error: 'Authentication required.' });
  }
  const nextUrl = encodeURIComponent(req.originalUrl || '/');
  return res.redirect(`/login?next=${nextUrl}`);
}

function requireGuest(req, res, next) {
  if (!req.user) return next();
  return res.redirect('/profile');
}

module.exports = {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  setAuthCookies,
  clearAuthCookies,
  attachUser,
  requireAuth,
  requireGuest,
};

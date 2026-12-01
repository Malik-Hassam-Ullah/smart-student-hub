function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      if (req.originalUrl.startsWith('/api/')) {
        return res.status(401).json({ ok: false, data: null, error: 'Authentication required.' });
      }
      return res.redirect(`/login?next=${encodeURIComponent(req.originalUrl || '/admin')}`);
    }
    if (!allowedRoles.includes(req.user.role)) {
      if (req.originalUrl.startsWith('/api/')) {
        return res.status(403).json({ ok: false, data: null, error: 'Forbidden: insufficient permissions.' });
      }
      return res.status(403).render('public/error', {
        title: 'Access Denied (403)',
        statusCode: 403,
        message: 'You do not have permission to access this area.',
      });
    }
    return next();
  };
}

const requireStaff = requireRole('admin', 'editor');
const requireAdmin = requireRole('admin');

module.exports = { requireRole, requireStaff, requireAdmin };

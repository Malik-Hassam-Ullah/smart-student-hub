const router = require('express').Router();
const { getSupabaseAdmin } = require('../../config/supabase');
const { RESOURCE_CATEGORIES } = require('../../config/constants');
const { verifyCsrf } = require('../../middleware/csrf');
const { makeSlug } = require('../../utils/slug');
const settings = require('../../services/settings');
const cache = require('../../utils/cache');

const labels = { resource: 'Resource category', blog: 'Blog category', program: 'Program' };
const builtIn = slug => RESOURCE_CATEGORIES.some(cat => cat.slug === slug);
const clean = value => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';

router.get('/', async (req, res, next) => {
  try {
    const kind = Object.hasOwn(labels, req.query.kind) ? req.query.kind : 'resource';
    const items = kind === 'program' ? res.locals.allPrograms : await settings.getCategories(kind);
    res.render('admin/catalog', {
      title: 'Programs & categories', activeNav: 'catalog', labels, kind, items,
      editing: items.find(item => item.id && item.id === req.query.edit),
    });
  } catch (err) { next(err); }
});

async function inUse(db, kind, row) {
  const checks = {
    program: ['resources', 'quizzes', 'resource_requests'].map(table => [table, 'program_id', row.id]),
    blog: [['posts', 'category_id', row.id]],
    resource: [['resources', 'category', row.slug], ['resources', 'category_id', row.id],
      ['resource_requests', 'category', row.slug]],
  };
  const url = kind === 'program' ? '/program/' : '/resources/';
  if (kind !== 'blog') checks[kind].push(['menu_items', 'url', url + row.slug]);
  if (kind !== 'program') checks[kind].push(['categories', 'parent_id', row.id]);
  for (const [table, field, value] of checks[kind]) {
    const { data, error } = await db.from(table).select('id').eq(field, value).limit(1);
    if (error) throw error;
    if (data.length) return true;
  }
  return false;
}

router.post('/:kind/:action', verifyCsrf, async (req, res) => {
  const { kind, action } = req.params;
  const json = req.is('application/json');
  const path = '/admin/catalog?kind=' + encodeURIComponent(kind);
  function fail(message) {
    if (json) return res.status(400).json({ ok: false, error: message });
    return res.redirect(path + '&err=' + encodeURIComponent(message));
  }
  if (!Object.hasOwn(labels, kind) || !['save', 'delete'].includes(action)) return fail('Invalid selection.');
  const program = kind === 'program';
  const table = program ? 'programs' : 'categories';
  const id = clean(req.body.id);
  const name = clean(req.body.name);
  const detail = clean(req.body.detail);
  try {
    const db = getSupabaseAdmin();
    let query = db.from(table).select('*');
    if (!program) query = query.eq('type', kind);
    const { data: rows, error } = await query;
    if (error) throw error;
    const existing = rows.find(row => row.id === id);
    if ((id || action === 'delete') && !existing) return fail('Item not found. Refresh and try again.');
    let item = existing;
    if (action === 'delete') {
      if (kind === 'resource' && builtIn(existing.slug)) return fail('Default categories cannot be removed.');
      if (await inUse(db, kind, existing)) return fail('This item is still in use. Reassign linked content and remove menu links first.');
      const result = await db.from(table).delete().eq('id', id);
      if (result.error) throw result.error;
    } else {
      if (!name || name.length > 100 || /[<>]/.test(name)) return fail('Enter a name of 1–100 characters without angle brackets.');
      if (detail.length > 300) return fail('Keep the optional details under 301 characters.');
      const slug = existing?.slug || makeSlug(name, kind);
      if (rows.some(row => row.id !== id && (row.slug === slug || row.name.toLowerCase() === name.toLowerCase())) ||
          (kind === 'resource' && (slug === 'all' || (!id && builtIn(slug))))) return fail('That name is already in use. Choose another name.');
      const values = { name, [program ? 'level' : 'description']: detail };
      const result = await (id ? db.from(table).update(values).eq('id', id)
        : db.from(table).insert({ ...values, slug, ...(!program && { type: kind }), sort_order: rows.length + 1 }))
        .select('*').single();
      if (result.error) throw result.error;
      item = result.data;
    }
    cache.invalidatePrefix('categories:');
    cache.del('programs:all');
    cache.del('sitemap:xml');
    await settings.logActivity({ userId: req.user.id, entity: kind, entityId: item.id,
      action: action === 'delete' ? action : id ? 'update' : 'create', details: { name: item.name } });
    if (json) return res.json({ ok: true, item });
    return res.redirect(path + '&notice=' + encodeURIComponent(labels[kind] + (action === 'delete' ? ' removed.' : ' saved.')));
  } catch (err) {
    return fail(err.code === '23505' ? 'That name is already in use.' : 'Could not save the change. Check the database connection and try again.');
  }
});

module.exports = router;

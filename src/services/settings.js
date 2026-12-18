const { getSupabaseAdmin } = require('../config/supabase');
const { RESOURCE_CATEGORIES } = require('../config/constants');
const cache = require('../utils/cache');

const DEFAULT_SETTINGS = {
  general: {
    site_name: 'Study Hub',
    tagline: 'Free Academic Resources, Solved Assignments & Workshop Quizzes for Pakistani Students',
    email: 'support@studyhub.pk',
    phone: '+92 300 0000000',
    whatsapp: '923000000000',
    address: 'Islamabad, Pakistan',
    footer_text: 'Empowering distance-learning students across Pakistan with free, verified study material.',
    social_facebook: 'https://facebook.com',
    social_youtube: 'https://youtube.com',
    social_whatsapp: 'https://whatsapp.com',
  },
  reading: {
    items_per_page: 12,
    quiz_per_page: 12,
    blog_per_page: 9,
  },
  discussion: {
    comment_moderation: true,
    registration_enabled: true,
  },
  seo: {
    default_title: 'Study Hub — Free University Study Material, Solved Assignments & Quizzes',
    default_description: 'Download free solved assignments, key books, past papers, lesson plans, thesis guides, and attempt solved workshop quizzes online.',
    og_image: '',
  },
  appearance: {
    primary_color: '#0f52ba',
    accent_color: '#0d9488',
    logo_url: '',
    favicon_url: '',
    ad_slots: {
      enabled: false,
      header_banner_html: '',
      sidebar_banner_html: '',
      download_banner_html: '',
    },
    homepage_sections: [
      { id: 'hero', label: 'Hero Search', enabled: true },
      { id: 'categories', label: 'What We Offer', enabled: true },
      { id: 'latest_resources', label: 'Latest Uploads', enabled: true },
      { id: 'featured_quizzes', label: 'Featured Quizzes', enabled: true },
      { id: 'latest_posts', label: 'Latest Blog Posts', enabled: true },
      { id: 'recent_comments', label: 'Community Comments', enabled: true },
    ],
  },
  scripts: {
    header_scripts: '',
    footer_scripts: '',
    maintenance_mode: false,
    maintenance_message: 'Study Hub is undergoing scheduled maintenance. Please check back shortly.',
  },
};

const DEFAULT_MENUS = {
  header: [
    { label: 'Home', url: '/', target: '_self' },
    { label: 'Solved Assignments', url: '/resources/solved-assignments', target: '_self' },
    { label: 'Past Papers', url: '/resources/past-papers', target: '_self' },
    { label: 'Books', url: '/resources/books-key-books', target: '_self' },
    { label: 'Quizzes', url: '/quizzes', target: '_self' },
    { label: 'Blog', url: '/blog', target: '_self' },
    { label: 'Contact', url: '/contact', target: '_self' },
  ],
  footer: [
    { label: 'About Us', url: '/about', target: '_self' },
    { label: 'Contact Us', url: '/contact', target: '_self' },
    { label: 'Privacy Policy', url: '/page/privacy-policy', target: '_self' },
    { label: 'Terms of Use', url: '/page/terms', target: '_self' },
    { label: 'Sitemap', url: '/sitemap.xml', target: '_self' },
  ],
};

async function getAllSettings() {
  const cached = cache.get('settings:all');
  if (cached) return cached;

  const merged = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  try {
    const admin = getSupabaseAdmin();
    const { data, error } = await admin.from('settings').select('key, value');
    if (!error && Array.isArray(data)) {
      for (const row of data) {
        if (merged[row.key] && row.value && typeof row.value === 'object') {
          merged[row.key] = { ...merged[row.key], ...row.value };
        } else if (row.value !== undefined) {
          merged[row.key] = row.value;
        }
      }
    }
  } catch {
    // Fallback to defaults if DB unconfigured during initial setup
  }

  return cache.set('settings:all', merged, 60_000);
}

async function updateSetting(key, value, userId = null) {
  const admin = getSupabaseAdmin();
  const { data: existing } = await admin.from('settings').select('value').eq('key', key).maybeSingle();
  const nextVal = existing?.value && typeof existing.value === 'object' && !Array.isArray(value)
    ? { ...existing.value, ...value }
    : value;

  const { error } = await admin
    .from('settings')
    .upsert({ key, value: nextVal, updated_at: new Date().toISOString() }, { onConflict: 'key' });
  if (error) throw error;

  cache.del('settings:all');
  await logActivity({ userId, action: 'update', entity: 'settings', entityId: key, details: { key } });
  return nextVal;
}

async function getMenus() {
  const cached = cache.get('menus:all');
  if (cached) return cached;

  const result = {
    header: [...DEFAULT_MENUS.header],
    footer: [...DEFAULT_MENUS.footer],
    raw: [],
  };

  try {
    const admin = getSupabaseAdmin();
    const { data: menus } = await admin.from('menus').select('id, name, location');
    const { data: items } = await admin
      .from('menu_items')
      .select('id, menu_id, label, url, target, parent_id, sort_order')
      .order('sort_order', { ascending: true });

    if (menus && menus.length > 0) {
      result.raw = menus.map((m) => ({
        ...m,
        items: (items || []).filter((i) => i.menu_id === m.id),
      }));
      for (const m of result.raw) {
        if (m.items.length > 0 && (m.location === 'header' || m.location === 'footer')) {
          result[m.location] = m.items;
        }
      }
    }
  } catch {
    // Fallback to defaults
  }

  return cache.set('menus:all', result, 60_000);
}

async function saveMenuItems(location, items, userId = null) {
  const admin = getSupabaseAdmin();
  let { data: menu } = await admin.from('menus').select('id').eq('location', location).maybeSingle();
  if (!menu) {
    const { data: created, error: createErr } = await admin
      .from('menus')
      .insert({ name: location === 'header' ? 'Main Header Menu' : 'Footer Quick Links', location })
      .select('id')
      .single();
    if (createErr) throw createErr;
    menu = created;
  }

  await admin.from('menu_items').delete().eq('menu_id', menu.id);

  if (Array.isArray(items) && items.length > 0) {
    const rows = items.map((item, idx) => ({
      menu_id: menu.id,
      label: String(item.label || '').trim().slice(0, 80),
      url: String(item.url || '/').trim().slice(0, 300),
      target: item.target === '_blank' ? '_blank' : '_self',
      sort_order: idx,
    })).filter((r) => r.label && r.url);

    if (rows.length > 0) {
      const { error: insertErr } = await admin.from('menu_items').insert(rows);
      if (insertErr) throw insertErr;
    }
  }

  cache.del('menus:all');
  await logActivity({ userId, action: 'update', entity: 'menu', entityId: location, details: { count: items?.length || 0 } });
}

async function getCategories(type = null) {
  const cacheKey = `categories:${type || 'all'}`;
  const cached = cache.get(cacheKey);
  if (cached) return cached;

  try {
    const admin = getSupabaseAdmin();
    let query = admin.from('categories').select('*').order('sort_order', { ascending: true }).order('name', { ascending: true });
    if (type) query = query.eq('type', type);
    const { data, error } = await query;
    if (!error && data && data.length > 0) {
      if (type === 'resource') {
        const rows = new Map(data.map(row => [row.slug, row]));
        const defaults = RESOURCE_CATEGORIES.map(cat => ({ ...cat, ...rows.get(cat.slug), builtIn: true }));
        const custom = data.filter(row => !defaults.some(cat => cat.slug === row.slug))
          .map(row => ({ ...row, name_ur: row.name }));
        return cache.set(cacheKey, [...defaults, ...custom], 60_000);
      }
      return cache.set(cacheKey, data, 60_000);
    }
  } catch {
    // Fallback below
  }

  if (type === 'resource' || !type) {
    const fallback = RESOURCE_CATEGORIES.map((c, idx) => ({ type: 'resource', ...c, builtIn: true, sort_order: idx + 1 }));
    if (type === 'resource') return fallback;
  }
  return [];
}

async function getPrograms() {
  const cached = cache.get('programs:all');
  if (cached) return cached;
  try {
    const admin = getSupabaseAdmin();
    const { data, error } = await admin
      .from('programs')
      .select('*')
      .order('sort_order', { ascending: true })
      .order('name', { ascending: true });
    if (!error && data) {
      return cache.set('programs:all', data, 60_000);
    }
  } catch {
    // ignore
  }
  return [];
}

async function logActivity({ userId = null, action, entity, entityId = '', details = {} }) {
  try {
    const admin = getSupabaseAdmin();
    await admin.from('activity_log').insert({
      user_id: userId,
      action,
      entity,
      entity_id: String(entityId || ''),
      details,
    });
  } catch {
    // Never break user flow if activity log insert fails
  }
}

module.exports = {
  DEFAULT_SETTINGS,
  DEFAULT_MENUS,
  getAllSettings,
  updateSetting,
  getMenus,
  saveMenuItems,
  getCategories,
  getPrograms,
  logActivity,
};

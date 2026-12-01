const { getSupabaseAdmin } = require('../config/supabase');
const { sanitizeRichHtml, sanitizePlainText } = require('../utils/sanitize');
const { ensureUniqueSlug } = require('../utils/slug');
const { logActivity } = require('./settings');
const cache = require('../utils/cache');

async function listPosts({
  category_id = '',
  tag = '',
  q = '',
  status = 'published',
  page = 1,
  limit = 9,
  includeCounts = false,
} = {}) {
  const admin = getSupabaseAdmin();
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 9));
  const from = (safePage - 1) * safeLimit;
  const to = from + safeLimit - 1;

  let query = admin
    .from('posts')
    .select('*, category:categories(id, name, slug), author:profiles(id, full_name, avatar_url)', { count: 'exact' });

  if (status && status !== 'all') {
    query = query.eq('status', status);
  } else if (!status) {
    query = query.neq('status', 'trash');
  }
  if (category_id) query = query.eq('category_id', category_id);
  if (tag) query = query.contains('tags', [tag]);
  if (q && q.trim()) {
    const term = q.trim().replace(/[,%()]/g, ' ');
    query = query.or(`title.ilike.%${term}%,excerpt.ilike.%${term}%,content.ilike.%${term}%`);
  }

  query = query.order('published_at', { ascending: false }).order('created_at', { ascending: false }).range(from, to);
  const { data, error, count } = await query;
  if (error) throw error;

  const result = {
    items: data || [],
    total: count || 0,
    page: safePage,
    limit: safeLimit,
    totalPages: Math.max(1, Math.ceil((count || 0) / safeLimit)),
  };

  if (includeCounts) {
    const counts = { all: 0, published: 0, draft: 0, trash: 0 };
    await Promise.all(
      ['published', 'draft', 'trash'].map(async (st) => {
        const { count: c } = await admin.from('posts').select('id', { count: 'exact', head: true }).eq('status', st);
        counts[st] = c || 0;
      })
    );
    counts.all = counts.published + counts.draft;
    result.statusCounts = counts;
  }

  return result;
}

async function getPostBySlug(slug, includeUnpublished = false) {
  const admin = getSupabaseAdmin();
  let query = admin
    .from('posts')
    .select('*, category:categories(id, name, slug), author:profiles(id, full_name, avatar_url)')
    .eq('slug', slug);
  if (!includeUnpublished) query = query.eq('status', 'published');
  const { data, error } = await query.maybeSingle();
  if (error) throw error;
  return data;
}

async function getPostById(id) {
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from('posts')
    .select('*, category:categories(id, name, slug)')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function getRelatedPosts(post, limit = 3) {
  const admin = getSupabaseAdmin();
  let query = admin
    .from('posts')
    .select('id, title, slug, excerpt, cover_url, published_at, created_at')
    .eq('status', 'published')
    .neq('id', post.id)
    .order('published_at', { ascending: false })
    .limit(limit);
  if (post.category_id) {
    query = query.eq('category_id', post.category_id);
  }
  const { data } = await query;
  return data || [];
}

function parseTags(rawTags) {
  if (Array.isArray(rawTags)) {
    return rawTags.map((t) => sanitizePlainText(t)).filter(Boolean);
  }
  if (typeof rawTags === 'string') {
    return rawTags.split(',').map((t) => sanitizePlainText(t)).filter(Boolean);
  }
  return [];
}

async function createPost(payload, userId = null) {
  const admin = getSupabaseAdmin();
  const title = sanitizePlainText(payload.title);
  const slug = await ensureUniqueSlug(admin, 'posts', payload.slug || title, null);

  const row = {
    title,
    slug,
    content: sanitizeRichHtml(payload.content || ''),
    excerpt: sanitizePlainText(payload.excerpt || ''),
    cover_url: (payload.cover_url || '').trim(),
    category_id: payload.category_id || null,
    tags: parseTags(payload.tags),
    status: ['draft', 'published', 'trash'].includes(payload.status) ? payload.status : 'published',
    meta_title: sanitizePlainText(payload.meta_title || ''),
    meta_description: sanitizePlainText(payload.meta_description || ''),
    author_id: userId,
    published_at: payload.published_at ? new Date(payload.published_at).toISOString() : new Date().toISOString(),
  };

  const { data, error } = await admin.from('posts').insert(row).select('*').single();
  if (error) throw error;

  cache.del('sitemap:xml');
  await logActivity({ userId, action: 'create', entity: 'post', entityId: data.id, details: { title: data.title } });
  return data;
}

async function updatePost(id, payload, userId = null) {
  const admin = getSupabaseAdmin();
  const existing = await getPostById(id);
  if (!existing) {
    const err = new Error('Post not found');
    err.status = 404;
    throw err;
  }

  const title = payload.title !== undefined ? sanitizePlainText(payload.title) : existing.title;
  const slug = await ensureUniqueSlug(admin, 'posts', payload.slug || title, id);

  const updates = {
    title,
    slug,
    content: payload.content !== undefined ? sanitizeRichHtml(payload.content) : existing.content,
    excerpt: payload.excerpt !== undefined ? sanitizePlainText(payload.excerpt) : existing.excerpt,
    cover_url: payload.cover_url !== undefined ? payload.cover_url.trim() : existing.cover_url,
    category_id: payload.category_id !== undefined ? (payload.category_id || null) : existing.category_id,
    tags: payload.tags !== undefined ? parseTags(payload.tags) : existing.tags,
    status: payload.status && ['draft', 'published', 'trash'].includes(payload.status) ? payload.status : existing.status,
    meta_title: payload.meta_title !== undefined ? sanitizePlainText(payload.meta_title) : existing.meta_title,
    meta_description: payload.meta_description !== undefined ? sanitizePlainText(payload.meta_description) : existing.meta_description,
    published_at: payload.published_at ? new Date(payload.published_at).toISOString() : existing.published_at,
  };

  const { data, error } = await admin.from('posts').update(updates).eq('id', id).select('*').single();
  if (error) throw error;

  cache.del('sitemap:xml');
  await logActivity({ userId, action: 'update', entity: 'post', entityId: id, details: { title: data.title } });
  return data;
}

async function bulkUpdatePosts(ids, action, userId = null) {
  if (!Array.isArray(ids) || ids.length === 0) return { affected: 0 };
  const admin = getSupabaseAdmin();
  if (action === 'delete') {
    const { error } = await admin.from('posts').delete().in('id', ids);
    if (error) throw error;
  } else if (['published', 'draft', 'trash'].includes(action)) {
    const { error } = await admin.from('posts').update({ status: action }).in('id', ids);
    if (error) throw error;
  }
  cache.del('sitemap:xml');
  await logActivity({ userId, action: `bulk_${action}`, entity: 'post', entityId: ids.join(',') });
  return { affected: ids.length };
}

// Static Pages
async function listPages({ status = 'all', q = '' } = {}) {
  const admin = getSupabaseAdmin();
  let query = admin.from('pages').select('*').order('title', { ascending: true });
  if (status && status !== 'all') query = query.eq('status', status);
  if (q && q.trim()) query = query.ilike('title', `%${q.trim()}%`);
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

async function getPageBySlug(slug, includeUnpublished = false) {
  const admin = getSupabaseAdmin();
  let query = admin.from('pages').select('*').eq('slug', slug);
  if (!includeUnpublished) query = query.eq('status', 'published');
  const { data, error } = await query.maybeSingle();
  if (error) throw error;
  return data;
}

async function getPageById(id) {
  const admin = getSupabaseAdmin();
  const { data, error } = await admin.from('pages').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return data;
}

async function savePage(id, payload, userId = null) {
  const admin = getSupabaseAdmin();
  const title = sanitizePlainText(payload.title);
  const slug = await ensureUniqueSlug(admin, 'pages', payload.slug || title, id || null);
  const row = {
    title,
    slug,
    content: sanitizeRichHtml(payload.content || ''),
    meta_title: sanitizePlainText(payload.meta_title || ''),
    meta_description: sanitizePlainText(payload.meta_description || ''),
    status: ['draft', 'published', 'trash'].includes(payload.status) ? payload.status : 'published',
  };

  let data;
  if (id) {
    const res = await admin.from('pages').update(row).eq('id', id).select('*').single();
    if (res.error) throw res.error;
    data = res.data;
  } else {
    const res = await admin.from('pages').insert(row).select('*').single();
    if (res.error) throw res.error;
    data = res.data;
  }

  cache.del('sitemap:xml');
  await logActivity({ userId, action: id ? 'update' : 'create', entity: 'page', entityId: data.id, details: { slug: data.slug } });
  return data;
}

async function deletePage(id, userId = null) {
  const admin = getSupabaseAdmin();
  const { error } = await admin.from('pages').delete().eq('id', id);
  if (error) throw error;
  cache.del('sitemap:xml');
  await logActivity({ userId, action: 'delete', entity: 'page', entityId: id });
}

module.exports = {
  listPosts,
  getPostBySlug,
  getPostById,
  getRelatedPosts,
  createPost,
  updatePost,
  bulkUpdatePosts,
  listPages,
  getPageBySlug,
  getPageById,
  savePage,
  deletePage,
};

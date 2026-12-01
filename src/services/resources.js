const { getSupabaseAdmin } = require('../config/supabase');
const { sanitizeRichHtml, sanitizePlainText } = require('../utils/sanitize');
const { ensureUniqueSlug } = require('../utils/slug');
const { logActivity } = require('./settings');
const cache = require('../utils/cache');

async function listResources({
  category = '',
  program_id = '',
  course_code = '',
  semester = '',
  q = '',
  sort = 'newest',
  status = 'published',
  page = 1,
  limit = 12,
  includeCounts = false,
} = {}) {
  const admin = getSupabaseAdmin();
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 12));
  const from = (safePage - 1) * safeLimit;
  const to = from + safeLimit - 1;

  let query = admin
    .from('resources')
    .select('*, program:programs(id, name, slug, level)', { count: 'exact' });

  if (status && status !== 'all') {
    query = query.eq('status', status);
  } else if (!status) {
    query = query.neq('status', 'trash');
  }

  if (category) {
    query = query.eq('category', category);
  }
  if (program_id) {
    query = query.eq('program_id', program_id);
  }
  if (course_code) {
    query = query.ilike('course_code', `%${course_code.trim()}%`);
  }
  if (semester) {
    query = query.ilike('semester', `%${semester.trim()}%`);
  }
  if (q && q.trim()) {
    const term = q.trim().replace(/[,%()]/g, ' ');
    query = query.or(`title.ilike.%${term}%,course_code.ilike.%${term}%,description.ilike.%${term}%`);
  }

  if (sort === 'downloads') {
    query = query.order('downloads', { ascending: false }).order('created_at', { ascending: false });
  } else if (sort === 'title') {
    query = query.order('title', { ascending: true });
  } else if (sort === 'views') {
    query = query.order('views', { ascending: false });
  } else {
    query = query.order('created_at', { ascending: false });
  }

  query = query.range(from, to);

  const { data, error, count } = await query;
  if (error) throw error;

  const total = count || 0;
  const result = {
    items: data || [],
    total,
    page: safePage,
    limit: safeLimit,
    totalPages: Math.max(1, Math.ceil(total / safeLimit)),
  };

  if (includeCounts) {
    const statuses = ['published', 'draft', 'trash'];
    const counts = { all: 0, published: 0, draft: 0, trash: 0 };
    await Promise.all(
      statuses.map(async (st) => {
        let cq = admin.from('resources').select('id', { count: 'exact', head: true }).eq('status', st);
        if (category) cq = cq.eq('category', category);
        const { count: c } = await cq;
        counts[st] = c || 0;
      })
    );
    counts.all = counts.published + counts.draft;
    result.statusCounts = counts;
  }

  return result;
}

async function getResourceBySlug(slug, includeUnpublished = false) {
  const admin = getSupabaseAdmin();
  let query = admin
    .from('resources')
    .select('*, program:programs(id, name, slug, level)')
    .eq('slug', slug);
  if (!includeUnpublished) {
    query = query.eq('status', 'published');
  }
  const { data, error } = await query.maybeSingle();
  if (error) throw error;
  return data;
}

async function getResourceById(id) {
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from('resources')
    .select('*, program:programs(id, name, slug, level)')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function getRelatedResources(resource, limit = 4) {
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from('resources')
    .select('id, title, slug, category, course_code, semester, downloads, thumbnail_url, created_at, program:programs(name)')
    .eq('status', 'published')
    .eq('category', resource.category)
    .neq('id', resource.id)
    .order('downloads', { ascending: false })
    .limit(limit);
  if (error) return [];
  return data || [];
}

async function createResource(payload, userId = null) {
  const admin = getSupabaseAdmin();
  const title = sanitizePlainText(payload.title);
  const slug = await ensureUniqueSlug(admin, 'resources', payload.slug || title, null);

  const row = {
    category: payload.category,
    title,
    slug,
    program_id: payload.program_id || null,
    course_code: sanitizePlainText(payload.course_code || '').toUpperCase(),
    semester: sanitizePlainText(payload.semester || ''),
    level: sanitizePlainText(payload.level || ''),
    description: sanitizeRichHtml(payload.description || ''),
    file_url: (payload.file_url || '').trim(),
    file_path: (payload.file_path || '').trim(),
    thumbnail_url: (payload.thumbnail_url || '').trim(),
    video_url: (payload.video_url || '').trim(),
    status: ['draft', 'published', 'trash'].includes(payload.status) ? payload.status : 'published',
    author_id: userId,
  };

  const { data, error } = await admin.from('resources').insert(row).select('*').single();
  if (error) throw error;

  cache.del('sitemap:xml');
  await logActivity({ userId, action: 'create', entity: 'resource', entityId: data.id, details: { title: data.title } });
  return data;
}

async function updateResource(id, payload, userId = null) {
  const admin = getSupabaseAdmin();
  const existing = await getResourceById(id);
  if (!existing) {
    const err = new Error('Resource not found');
    err.status = 404;
    throw err;
  }

  const title = payload.title !== undefined ? sanitizePlainText(payload.title) : existing.title;
  const slugBase = payload.slug !== undefined ? payload.slug : existing.slug;
  const slug = await ensureUniqueSlug(admin, 'resources', slugBase || title, id);

  const updates = {
    category: payload.category ?? existing.category,
    title,
    slug,
    program_id: payload.program_id !== undefined ? (payload.program_id || null) : existing.program_id,
    course_code: payload.course_code !== undefined ? sanitizePlainText(payload.course_code).toUpperCase() : existing.course_code,
    semester: payload.semester !== undefined ? sanitizePlainText(payload.semester) : existing.semester,
    level: payload.level !== undefined ? sanitizePlainText(payload.level) : existing.level,
    description: payload.description !== undefined ? sanitizeRichHtml(payload.description) : existing.description,
    file_url: payload.file_url !== undefined ? payload.file_url.trim() : existing.file_url,
    file_path: payload.file_path !== undefined ? payload.file_path.trim() : existing.file_path,
    thumbnail_url: payload.thumbnail_url !== undefined ? payload.thumbnail_url.trim() : existing.thumbnail_url,
    video_url: payload.video_url !== undefined ? payload.video_url.trim() : existing.video_url,
    status: payload.status && ['draft', 'published', 'trash'].includes(payload.status) ? payload.status : existing.status,
  };

  const { data, error } = await admin.from('resources').update(updates).eq('id', id).select('*').single();
  if (error) throw error;

  cache.del('sitemap:xml');
  await logActivity({ userId, action: 'update', entity: 'resource', entityId: id, details: { title: data.title } });
  return data;
}

async function duplicateResource(id, userId = null) {
  const existing = await getResourceById(id);
  if (!existing) {
    const err = new Error('Resource not found');
    err.status = 404;
    throw err;
  }
  return createResource(
    {
      ...existing,
      title: `${existing.title} (Copy)`,
      slug: `${existing.slug}-copy`,
      status: 'draft',
    },
    userId
  );
}

async function bulkUpdateResources(ids, action, userId = null) {
  if (!Array.isArray(ids) || ids.length === 0) return { affected: 0 };
  const admin = getSupabaseAdmin();

  if (action === 'delete') {
    const { error } = await admin.from('resources').delete().in('id', ids);
    if (error) throw error;
  } else if (['published', 'draft', 'trash'].includes(action)) {
    const { error } = await admin.from('resources').update({ status: action }).in('id', ids);
    if (error) throw error;
  } else {
    throw new Error('Unsupported bulk action');
  }

  cache.del('sitemap:xml');
  await logActivity({ userId, action: `bulk_${action}`, entity: 'resource', entityId: ids.join(','), details: { count: ids.length } });
  return { affected: ids.length };
}

async function bulkImportResources(rows, userId = null) {
  const created = [];
  for (const r of rows) {
    if (!r.title || !r.category) continue;
    const item = await createResource(
      {
        title: r.title,
        category: r.category,
        course_code: r.course_code || '',
        semester: r.semester || '',
        level: r.level || '',
        program_id: r.program_id || null,
        description: r.description || '',
        file_url: r.file_url || '',
        video_url: r.video_url || '',
        status: r.status || 'published',
      },
      userId
    );
    created.push(item);
  }
  return created;
}

async function incrementView(id) {
  const admin = getSupabaseAdmin();
  try {
    const { error } = await admin.rpc('increment_resource_views', { p_id: id });
    if (!error) return;
  } catch {
    // Fallback below
  }
  const { data } = await admin.from('resources').select('views').eq('id', id).maybeSingle();
  if (data) {
    await admin.from('resources').update({ views: Number(data.views || 0) + 1 }).eq('id', id);
  }
}

async function incrementDownload(id) {
  const admin = getSupabaseAdmin();
  try {
    const { data, error } = await admin.rpc('increment_resource_downloads', { p_id: id });
    if (!error && data !== null && data !== undefined) return Number(data);
  } catch {
    // Fallback below
  }
  const { data: row } = await admin.from('resources').select('downloads').eq('id', id).maybeSingle();
  const nextCount = Number(row?.downloads || 0) + 1;
  await admin.from('resources').update({ downloads: nextCount }).eq('id', id);
  return nextCount;
}

async function getDistinctSemesters() {
  const admin = getSupabaseAdmin();
  const { data } = await admin
    .from('resources')
    .select('semester')
    .eq('status', 'published')
    .neq('semester', '');
  const set = new Set((data || []).map((r) => r.semester).filter(Boolean));
  return Array.from(set).sort();
}

module.exports = {
  listResources,
  getResourceBySlug,
  getResourceById,
  getRelatedResources,
  createResource,
  updateResource,
  duplicateResource,
  bulkUpdateResources,
  bulkImportResources,
  incrementView,
  incrementDownload,
  getDistinctSemesters,
};

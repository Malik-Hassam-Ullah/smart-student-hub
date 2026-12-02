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
  format = '',
  medium = '',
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
  if (format) {
    query = query.eq('format', format);
  }
  if (medium) {
    query = query.eq('medium', medium);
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
    format: sanitizePlainText(payload.format || 'PDF') || 'PDF',
    assignment_no: sanitizePlainText(payload.assignment_no || ''),
    medium: ['English', 'Urdu', 'Both'].includes(payload.medium) ? payload.medium : 'English',
    file_size_label: sanitizePlainText(payload.file_size_label || ''),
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
    format: payload.format !== undefined ? (sanitizePlainText(payload.format) || 'PDF') : (existing.format || 'PDF'),
    assignment_no: payload.assignment_no !== undefined ? sanitizePlainText(payload.assignment_no) : (existing.assignment_no || ''),
    medium: payload.medium && ['English', 'Urdu', 'Both'].includes(payload.medium) ? payload.medium : (existing.medium || 'English'),
    file_size_label: payload.file_size_label !== undefined ? sanitizePlainText(payload.file_size_label) : (existing.file_size_label || ''),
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
        format: r.format || 'PDF',
        assignment_no: r.assignment_no || '',
        medium: r.medium || 'English',
        file_size_label: r.file_size_label || '',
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

async function getTrendingCourseCodes(limit = 8) {
  const cached = cache.get(`trending:codes:${limit}`);
  if (cached) return cached;
  try {
    const admin = getSupabaseAdmin();
    const { data } = await admin
      .from('resources')
      .select('course_code, downloads, views')
      .eq('status', 'published')
      .neq('course_code', '')
      .order('views', { ascending: false })
      .limit(100);

    const scoreMap = new Map();
    for (const r of data || []) {
      const code = String(r.course_code || '').trim().toUpperCase();
      if (!code) continue;
      scoreMap.set(code, (scoreMap.get(code) || 0) + Number(r.views || 0) + Number(r.downloads || 0) * 2 + 1);
    }
    const list = Array.from(scoreMap.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([code]) => code);
    return cache.set(`trending:codes:${limit}`, list, 60_000);
  } catch {
    return [];
  }
}

async function getCourseHubData(code) {
  const cleanCode = sanitizePlainText(code || '').toUpperCase();
  const admin = getSupabaseAdmin();
  const [{ data: resources }, { data: quizzes }] = await Promise.all([
    admin
      .from('resources')
      .select('*, program:programs(id, name, slug, level)')
      .eq('status', 'published')
      .ilike('course_code', cleanCode)
      .order('downloads', { ascending: false })
      .limit(100),
    admin
      .from('quizzes')
      .select('*, program:programs(id, name, slug)')
      .eq('status', 'published')
      .ilike('course_code', cleanCode)
      .order('created_at', { ascending: false })
      .limit(20),
  ]);

  const grouped = {};
  for (const r of resources || []) {
    if (!grouped[r.category]) grouped[r.category] = [];
    grouped[r.category].push(r);
  }

  return {
    code: cleanCode,
    resources: resources || [],
    grouped,
    quizzes: quizzes || [],
  };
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
  getTrendingCourseCodes,
  getCourseHubData,
};

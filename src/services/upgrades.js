const { getSupabaseAdmin } = require('../config/supabase');
const { sanitizePlainText, isSafeHttpUrl } = require('../utils/sanitize');
const { logActivity } = require('./settings');
const cache = require('../utils/cache');

async function autocompleteSearch(rawQuery) {
  const q = String(rawQuery || '').trim().replace(/[,%()]/g, ' ');
  if (q.length < 2) {
    return { codes: [], resources: [], quizzes: [] };
  }

  const admin = getSupabaseAdmin();
  const [{ data: resRows }, { data: quizRows }] = await Promise.all([
    admin
      .from('resources')
      .select('id, title, slug, category, course_code, format, semester')
      .eq('status', 'published')
      .or(`title.ilike.%${q}%,course_code.ilike.%${q}%`)
      .order('downloads', { ascending: false })
      .limit(6),
    admin
      .from('quizzes')
      .select('id, title, slug, course_code')
      .eq('status', 'published')
      .or(`title.ilike.%${q}%,course_code.ilike.%${q}%`)
      .order('created_at', { ascending: false })
      .limit(4),
  ]);

  const codeSet = new Set();
  for (const r of resRows || []) {
    if (r.course_code) codeSet.add(r.course_code.toUpperCase());
  }
  for (const qz of quizRows || []) {
    if (qz.course_code) codeSet.add(qz.course_code.toUpperCase());
  }

  return {
    codes: Array.from(codeSet).slice(0, 4),
    resources: resRows || [],
    quizzes: quizRows || [],
  };
}

async function logSearchQuery(query, resultsCount) {
  const clean = sanitizePlainText(query || '').slice(0, 120);
  if (!clean) return;
  try {
    const admin = getSupabaseAdmin();
    await admin.from('search_logs').insert({
      query: clean,
      results_count: Math.max(0, Number(resultsCount) || 0),
    });
  } catch {
    // Graceful no-op if migration not applied yet
  }
}

async function getTopMissingSearches(limit = 12) {
  try {
    const admin = getSupabaseAdmin();
    const { data, error } = await admin
      .from('search_logs')
      .select('query, created_at')
      .eq('results_count', 0)
      .order('created_at', { ascending: false })
      .limit(200);
    if (error || !data) return [];

    const counts = new Map();
    for (const row of data) {
      const k = row.query.toLowerCase();
      const prev = counts.get(k) || { query: row.query, count: 0, lastAt: row.created_at };
      prev.count += 1;
      counts.set(k, prev);
    }
    return Array.from(counts.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, limit);
  } catch {
    return [];
  }
}

// Bookmarks / My Study Folder
async function listUserBookmarks(userId) {
  try {
    const admin = getSupabaseAdmin();
    const { data: rows, error } = await admin
      .from('bookmarks')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(100);
    if (error || !rows || rows.length === 0) return [];

    const resIds = rows.filter((b) => b.item_type === 'resource').map((b) => b.item_id);
    const quizIds = rows.filter((b) => b.item_type === 'quiz').map((b) => b.item_id);

    const [{ data: resources }, { data: quizzes }] = await Promise.all([
      resIds.length ? admin.from('resources').select('id, title, slug, category, course_code, format, semester').in('id', resIds) : { data: [] },
      quizIds.length ? admin.from('quizzes').select('id, title, slug, course_code').in('id', quizIds) : { data: [] },
    ]);

    const resMap = new Map((resources || []).map((r) => [r.id, r]));
    const quizMap = new Map((quizzes || []).map((q) => [q.id, q]));

    return rows
      .map((b) => ({
        ...b,
        item: b.item_type === 'resource' ? resMap.get(b.item_id) : quizMap.get(b.item_id),
      }))
      .filter((b) => Boolean(b.item));
  } catch {
    return [];
  }
}

async function isBookmarked(userId, itemType, itemId) {
  if (!userId || !itemId) return false;
  try {
    const admin = getSupabaseAdmin();
    const { data } = await admin
      .from('bookmarks')
      .select('id')
      .eq('user_id', userId)
      .eq('item_type', itemType)
      .eq('item_id', itemId)
      .maybeSingle();
    return Boolean(data);
  } catch {
    return false;
  }
}

async function toggleBookmark({ userId, itemType, itemId }) {
  const admin = getSupabaseAdmin();
  const { data: existing } = await admin
    .from('bookmarks')
    .select('id')
    .eq('user_id', userId)
    .eq('item_type', itemType)
    .eq('item_id', itemId)
    .maybeSingle();

  if (existing) {
    const { error } = await admin.from('bookmarks').delete().eq('id', existing.id);
    if (error) throw error;
    return { bookmarked: false };
  }

  const { error } = await admin.from('bookmarks').insert({
    user_id: userId,
    item_type: itemType,
    item_id: itemId,
    progress_status: 'todo',
  });
  if (error) throw error;
  return { bookmarked: true };
}

async function updateBookmarkProgress({ userId, bookmarkId, progressStatus }) {
  const admin = getSupabaseAdmin();
  const valid = ['todo', 'in_progress', 'completed'].includes(progressStatus) ? progressStatus : 'todo';
  const { error } = await admin
    .from('bookmarks')
    .update({ progress_status: valid })
    .eq('id', bookmarkId)
    .eq('user_id', userId);
  if (error) throw error;
  return { progress_status: valid };
}

// Missing Resource Requests
async function listRequests({ status = 'all', q = '', page = 1, limit = 20 } = {}) {
  try {
    const admin = getSupabaseAdmin();
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(50, Math.max(1, Number(limit) || 20));
    const from = (safePage - 1) * safeLimit;
    const to = from + safeLimit - 1;

    let query = admin
      .from('resource_requests')
      .select('*, program:programs(id, name, slug)', { count: 'exact' });
    if (status && status !== 'all') query = query.eq('status', status);
    if (q && q.trim()) {
      const term = q.trim().replace(/[,%()]/g, ' ');
      query = query.or(`title.ilike.%${term}%,course_code.ilike.%${term}%`);
    }
    query = query.order('upvotes', { ascending: false }).order('created_at', { ascending: false }).range(from, to);

    const { data, count, error } = await query;
    if (error) return { items: [], total: 0, page: 1, totalPages: 1 };
    return {
      items: data || [],
      total: count || 0,
      page: safePage,
      totalPages: Math.max(1, Math.ceil((count || 0) / safeLimit)),
    };
  } catch {
    return { items: [], total: 0, page: 1, totalPages: 1 };
  }
}

async function createRequest({ course_code, title, category, program_id, notes, userId = null }) {
  const admin = getSupabaseAdmin();
  const row = {
    course_code: sanitizePlainText(course_code || '').toUpperCase().slice(0, 30),
    title: sanitizePlainText(title || '').slice(0, 180),
    category: sanitizePlainText(category || 'solved-assignments'),
    program_id: program_id || null,
    notes: sanitizePlainText(notes || '').slice(0, 500),
    user_id: userId,
    upvotes: 1,
    status: 'open',
  };
  const { data, error } = await admin.from('resource_requests').insert(row).select('*').single();
  if (error) throw error;
  return data;
}

async function upvoteRequest(requestId, voterKey) {
  const admin = getSupabaseAdmin();
  try {
    const { data, error } = await admin.rpc('increment_request_upvote', {
      p_request_id: requestId,
      p_voter_key: String(voterKey).slice(0, 120),
    });
    if (!error && data !== null && data !== undefined) return Number(data);
  } catch {
    // Fallback below
  }
  const { data: row } = await admin.from('resource_requests').select('upvotes').eq('id', requestId).maybeSingle();
  if (!row) return 0;
  const nextVotes = Number(row.upvotes || 0) + 1;
  await admin.from('resource_requests').update({ upvotes: nextVotes }).eq('id', requestId);
  return nextVotes;
}

async function updateRequestStatus(id, status, userId = null) {
  const admin = getSupabaseAdmin();
  const safeStatus = ['open', 'fulfilled', 'closed'].includes(status) ? status : 'open';
  const { error } = await admin.from('resource_requests').update({ status: safeStatus }).eq('id', id);
  if (error) throw error;
  await logActivity({ userId, action: `request_${safeStatus}`, entity: 'resource_request', entityId: id });
}

async function deleteRequest(id, userId = null) {
  const admin = getSupabaseAdmin();
  const { error } = await admin.from('resource_requests').delete().eq('id', id);
  if (error) throw error;
  await logActivity({ userId, action: 'delete', entity: 'resource_request', entityId: id });
}

// Announcements / Notice Board
async function listActiveAnnouncements() {
  const cached = cache.get('announcements:active');
  if (cached) return cached;
  try {
    const admin = getSupabaseAdmin();
    const { data, error } = await admin
      .from('announcements')
      .select('*')
      .eq('is_active', true)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: false })
      .limit(10);
    if (error || !data) return [];
    const now = Date.now();
    const active = data.filter((a) => !a.expires_at || new Date(a.expires_at).getTime() > now);
    return cache.set('announcements:active', active, 60_000);
  } catch {
    return [];
  }
}

async function listAllAnnouncements() {
  try {
    const admin = getSupabaseAdmin();
    const { data, error } = await admin
      .from('announcements')
      .select('*')
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: false });
    if (error) return [];
    return data || [];
  } catch {
    return [];
  }
}

async function saveAnnouncement(id, payload, userId = null) {
  const admin = getSupabaseAdmin();
  const linkUrl = (payload.link_url || '').trim();
  const row = {
    title: sanitizePlainText(payload.title || '').slice(0, 220),
    badge_text: sanitizePlainText(payload.badge_text || 'Notice').slice(0, 40),
    link_url: linkUrl && isSafeHttpUrl(linkUrl) ? linkUrl : '',
    variant: ['info', 'urgent', 'success'].includes(payload.variant) ? payload.variant : 'info',
    is_active: payload.is_active === true || payload.is_active === 'on' || payload.is_active === 'true',
    expires_at: payload.expires_at ? new Date(payload.expires_at).toISOString() : null,
    sort_order: Number(payload.sort_order) || 0,
  };
  let data;
  if (id) {
    const res = await admin.from('announcements').update(row).eq('id', id).select('*').single();
    if (res.error) throw res.error;
    data = res.data;
  } else {
    const res = await admin.from('announcements').insert(row).select('*').single();
    if (res.error) throw res.error;
    data = res.data;
  }
  cache.del('announcements:active');
  await logActivity({ userId, action: id ? 'update' : 'create', entity: 'announcement', entityId: data.id });
  return data;
}

async function deleteAnnouncement(id, userId = null) {
  const admin = getSupabaseAdmin();
  const { error } = await admin.from('announcements').delete().eq('id', id);
  if (error) throw error;
  cache.del('announcements:active');
  await logActivity({ userId, action: 'delete', entity: 'announcement', entityId: id });
}

// Broken Link Health Checker
async function checkBrokenResourceLinks(limit = 30) {
  const admin = getSupabaseAdmin();
  const { data } = await admin
    .from('resources')
    .select('id, title, slug, file_url')
    .neq('status', 'trash')
    .neq('file_url', '')
    .order('updated_at', { ascending: false })
    .limit(limit);

  const results = [];
  for (const r of data || []) {
    if (!r.file_url || !r.file_url.startsWith('http')) continue;
    let status = 0;
    let ok = false;
    let note = '';
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const res = await fetch(r.file_url, { method: 'HEAD', signal: controller.signal });
      clearTimeout(timer);
      status = res.status;
      ok = res.ok || res.status === 405; // Some hosts reject HEAD with 405
      note = ok ? 'Reachable' : `HTTP ${res.status}`;
    } catch (err) {
      note = err.name === 'AbortError' ? 'Timeout' : err.message;
    }
    results.push({ id: r.id, title: r.title, slug: r.slug, url: r.file_url, status, ok, note });
  }
  return results;
}

async function getPublicPlatformStats() {
  const cached = cache.get('stats:public');
  if (cached) return cached;
  try {
    const admin = getSupabaseAdmin();
    const [{ count: resCount }, { count: quizCount }, { data: dlRows }] = await Promise.all([
      admin.from('resources').select('id', { count: 'exact', head: true }).eq('status', 'published'),
      admin.from('quizzes').select('id', { count: 'exact', head: true }).eq('status', 'published'),
      admin.from('resources').select('downloads').eq('status', 'published'),
    ]);
    const downloads = (dlRows || []).reduce((sum, r) => sum + Number(r.downloads || 0), 0);
    return cache.set('stats:public', { resources: resCount || 0, quizzes: quizCount || 0, downloads }, 60_000);
  } catch {
    return { resources: 0, quizzes: 0, downloads: 0 };
  }
}

async function getSidebarWidgetsData() {
  const cached = cache.get('sidebar:widgets');
  if (cached) return cached;
  try {
    const admin = getSupabaseAdmin();
    const [{ data: popularResources }, { data: allResCats }, { data: recentComments }, { data: recentPosts }] = await Promise.all([
      admin
        .from('resources')
        .select('id, title, slug, course_code, format, downloads')
        .eq('status', 'published')
        .order('downloads', { ascending: false })
        .limit(5),
      admin
        .from('resources')
        .select('category')
        .eq('status', 'published'),
      admin
        .from('comments')
        .select('id, name, body, created_at')
        .eq('status', 'approved')
        .order('created_at', { ascending: false })
        .limit(4),
      admin
        .from('posts')
        .select('id, title, slug, published_at, created_at')
        .eq('status', 'published')
        .order('published_at', { ascending: false })
        .limit(4),
    ]);

    const categoryCounts = {};
    for (const r of allResCats || []) {
      categoryCounts[r.category] = (categoryCounts[r.category] || 0) + 1;
    }

    return cache.set(
      'sidebar:widgets',
      {
        popularResources: popularResources || [],
        categoryCounts,
        recentComments: recentComments || [],
        recentPosts: recentPosts || [],
      },
      60_000
    );
  } catch {
    return { popularResources: [], categoryCounts: {}, recentComments: [], recentPosts: [] };
  }
}

module.exports = {
  autocompleteSearch,
  logSearchQuery,
  getTopMissingSearches,
  listUserBookmarks,
  isBookmarked,
  toggleBookmark,
  updateBookmarkProgress,
  listRequests,
  createRequest,
  upvoteRequest,
  updateRequestStatus,
  deleteRequest,
  listActiveAnnouncements,
  listAllAnnouncements,
  saveAnnouncement,
  deleteAnnouncement,
  checkBrokenResourceLinks,
  getPublicPlatformStats,
  getSidebarWidgetsData,
};

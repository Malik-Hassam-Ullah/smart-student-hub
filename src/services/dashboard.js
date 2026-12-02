const { getSupabaseAdmin } = require('../config/supabase');
const upgradesService = require('./upgrades');

async function getAdminDashboardStats() {
  const admin = getSupabaseAdmin();

  const [
    resCount,
    quizCount,
    postCount,
    userCount,
    pendingCommentsCount,
    unreadMessagesCount,
    allResourceTotals,
    recentUploads,
    recentActivity,
    dailyMetrics,
    missingSearches,
    openRequestsRes,
  ] = await Promise.all([
    admin.from('resources').select('id', { count: 'exact', head: true }).neq('status', 'trash'),
    admin.from('quizzes').select('id', { count: 'exact', head: true }).neq('status', 'trash'),
    admin.from('posts').select('id', { count: 'exact', head: true }).neq('status', 'trash'),
    admin.from('profiles').select('id', { count: 'exact', head: true }),
    admin.from('comments').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    admin.from('contact_messages').select('id', { count: 'exact', head: true }).eq('is_read', false),
    admin.from('resources').select('downloads, views').neq('status', 'trash'),
    admin.from('resources').select('id, title, slug, category, course_code, status, downloads, created_at').order('created_at', { ascending: false }).limit(6),
    admin.from('activity_log').select('id, action, entity, entity_id, details, created_at, actor:profiles(full_name)').order('created_at', { ascending: false }).limit(10),
    admin.from('daily_metrics').select('day, views, downloads').order('day', { ascending: true }).limit(30),
    upgradesService.getTopMissingSearches(10),
    admin.from('resource_requests').select('id', { count: 'exact', head: true }).eq('status', 'open'),
  ]);

  const totalDownloads = (allResourceTotals.data || []).reduce((sum, r) => sum + Number(r.downloads || 0), 0);
  const totalViews = (allResourceTotals.data || []).reduce((sum, r) => sum + Number(r.views || 0), 0);

  // Build 30-day series padded with zeros for days without rows
  const metricMap = new Map((dailyMetrics.data || []).map((m) => [String(m.day).slice(0, 10), m]));
  const chart30Days = [];
  const today = new Date();
  for (let i = 29; i >= 0; i -= 1) {
    const d = new Date(today);
    d.setUTCDate(today.getUTCDate() - i);
    const key = d.toISOString().slice(0, 10);
    const hit = metricMap.get(key);
    chart30Days.push({
      day: key,
      views: Number(hit?.views || 0),
      downloads: Number(hit?.downloads || 0),
    });
  }

  return {
    counts: {
      resources: resCount.count || 0,
      quizzes: quizCount.count || 0,
      posts: postCount.count || 0,
      users: userCount.count || 0,
      downloads: totalDownloads,
      views: totalViews,
      pendingComments: pendingCommentsCount.count || 0,
      unreadMessages: unreadMessagesCount.count || 0,
      openRequests: openRequestsRes?.count || 0,
    },
    recentUploads: recentUploads.data || [],
    recentActivity: recentActivity.data || [],
    missingSearches: missingSearches || [],
    chart30Days,
  };
}

module.exports = { getAdminDashboardStats };

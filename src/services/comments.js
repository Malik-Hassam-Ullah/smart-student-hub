const { getSupabaseAdmin } = require('../config/supabase');
const { sanitizePlainText } = require('../utils/sanitize');
const { getAllSettings, logActivity } = require('./settings');
const { sendMailSafe } = require('../utils/mailer');

async function listComments({
  parentType = '',
  parentId = '',
  status = 'approved',
  q = '',
  page = 1,
  limit = 20,
  includeCounts = false,
} = {}) {
  const admin = getSupabaseAdmin();
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
  const from = (safePage - 1) * safeLimit;
  const to = from + safeLimit - 1;

  let query = admin
    .from('comments')
    .select('*, author:profiles!comments_user_id_fkey(id, full_name, avatar_url, email)', { count: 'exact' });

  if (parentType) query = query.eq('parent_type', parentType);
  if (parentId) query = query.eq('parent_id', parentId);
  if (status && status !== 'all') {
    query = query.eq('status', status);
  }
  if (q && q.trim()) {
    const term = q.trim().replace(/[,%()]/g, ' ');
    query = query.or(`name.ilike.%${term}%,body.ilike.%${term}%`);
  }

  query = query.order('created_at', { ascending: false }).range(from, to);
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
    const counts = { all: 0, pending: 0, approved: 0, spam: 0, trash: 0 };
    await Promise.all(
      ['pending', 'approved', 'spam', 'trash'].map(async (st) => {
        const { count: c } = await admin.from('comments').select('id', { count: 'exact', head: true }).eq('status', st);
        counts[st] = c || 0;
      })
    );
    counts.all = counts.pending + counts.approved + counts.spam;
    result.statusCounts = counts;
  }

  return result;
}

async function listRecentApprovedComments(limit = 6) {
  const admin = getSupabaseAdmin();
  const { data } = await admin
    .from('comments')
    .select('id, parent_type, parent_id, name, body, reply_body, created_at')
    .eq('status', 'approved')
    .order('created_at', { ascending: false })
    .limit(limit);
  return data || [];
}

async function createComment({ parentType, parentId = null, user, body }) {
  const admin = getSupabaseAdmin();
  const settings = await getAllSettings();
  const moderationOn = settings?.discussion?.comment_moderation !== false;

  const cleanBody = sanitizePlainText(body);
  if (!cleanBody || cleanBody.length < 2) {
    const err = new Error('Comment cannot be empty.');
    err.status = 400;
    throw err;
  }

  const row = {
    parent_type: parentType,
    parent_id: parentType === 'home' ? null : parentId,
    user_id: user.id,
    name: sanitizePlainText(user.full_name || user.email?.split('@')[0] || 'Student'),
    body: cleanBody.slice(0, 2000),
    status: moderationOn && !['admin', 'editor'].includes(user.role) ? 'pending' : 'approved',
  };

  const { data, error } = await admin.from('comments').insert(row).select('*').single();
  if (error) throw error;
  return data;
}

async function moderateComment(id, status, userId = null) {
  const admin = getSupabaseAdmin();
  if (status === 'delete') {
    const { error } = await admin.from('comments').delete().eq('id', id);
    if (error) throw error;
  } else {
    const { error } = await admin.from('comments').update({ status }).eq('id', id);
    if (error) throw error;
  }
  await logActivity({ userId, action: `comment_${status}`, entity: 'comment', entityId: id });
}

async function replyComment(id, replyBody, userId = null) {
  const admin = getSupabaseAdmin();
  const cleanReply = sanitizePlainText(replyBody);
  const { data: comment, error } = await admin
    .from('comments')
    .update({ reply_body: cleanReply, reply_by: userId, status: 'approved' })
    .eq('id', id)
    .select('*, author:profiles!comments_user_id_fkey(email, full_name)')
    .single();
  if (error) throw error;

  if (comment?.author?.email && cleanReply) {
    await sendMailSafe({
      to: comment.author.email,
      subject: 'Someone replied to your comment on Study Hub',
      text: `Hi ${comment.author.full_name || 'Student'},\n\nAn administrator replied to your comment:\n"${cleanReply}"\n`,
    });
  }

  await logActivity({ userId, action: 'reply', entity: 'comment', entityId: id });
  return comment;
}

async function bulkModerateComments(ids, action, userId = null) {
  if (!Array.isArray(ids) || ids.length === 0) return { affected: 0 };
  const admin = getSupabaseAdmin();
  if (action === 'delete') {
    const { error } = await admin.from('comments').delete().in('id', ids);
    if (error) throw error;
  } else if (['approved', 'pending', 'spam', 'trash'].includes(action)) {
    const { error } = await admin.from('comments').update({ status: action }).in('id', ids);
    if (error) throw error;
  }
  await logActivity({ userId, action: `bulk_${action}`, entity: 'comment', entityId: ids.join(',') });
  return { affected: ids.length };
}

module.exports = {
  listComments,
  listRecentApprovedComments,
  createComment,
  moderateComment,
  replyComment,
  bulkModerateComments,
};

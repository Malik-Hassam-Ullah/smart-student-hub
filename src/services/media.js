const crypto = require('crypto');
const path = require('path');
const { env } = require('../config/env');
const { getSupabaseAdmin } = require('../config/supabase');
const { ALLOWED_UPLOAD_MIMES, ALLOWED_EXTENSIONS, MAX_UPLOAD_BYTES } = require('../config/constants');
const { logActivity } = require('./settings');

function validateUploadFile(file) {
  if (!file) {
    const err = new Error('No file was provided.');
    err.status = 400;
    throw err;
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    const err = new Error('File exceeds the 50 MB upload limit.');
    err.status = 400;
    throw err;
  }
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext) || !ALLOWED_UPLOAD_MIMES.has(file.mimetype)) {
    const err = new Error(`Unsupported file type (${ext || file.mimetype}). Allowed: PDF, DOC/DOCX, PPT/PPTX, ZIP, JPG, PNG, WEBP, GIF.`);
    err.status = 400;
    throw err;
  }
  return ext;
}

async function uploadToStorage(file, userId = null, folder = 'files') {
  const ext = validateUploadFile(file);
  const admin = getSupabaseAdmin();
  const bucket = env.SUPABASE_STORAGE_BUCKET;

  const now = new Date();
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const randomName = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${ext}`;
  const storagePath = `${folder}/${yyyy}/${mm}/${randomName}`;

  const { error: uploadError } = await admin.storage
    .from(bucket)
    .upload(storagePath, file.buffer, {
      contentType: file.mimetype,
      upsert: false,
    });

  if (uploadError) {
    throw new Error(`Storage upload failed: ${uploadError.message}`);
  }

  const { data: urlData } = admin.storage.from(bucket).getPublicUrl(storagePath);
  const publicUrl = urlData?.publicUrl || '';

  const { data: mediaRow, error: dbErr } = await admin
    .from('media')
    .insert({
      file_name: file.originalname.slice(0, 255),
      path: storagePath,
      url: publicUrl,
      mime: file.mimetype,
      size: file.size,
      uploaded_by: userId,
    })
    .select('*')
    .single();

  if (dbErr) throw dbErr;

  await logActivity({
    userId,
    action: 'upload',
    entity: 'media',
    entityId: mediaRow.id,
    details: { file_name: mediaRow.file_name, size: mediaRow.size },
  });

  return mediaRow;
}

async function listMedia({ q = '', type = 'all', page = 1, limit = 24 } = {}) {
  const admin = getSupabaseAdmin();
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 24));
  const from = (safePage - 1) * safeLimit;
  const to = from + safeLimit - 1;

  let query = admin.from('media').select('*', { count: 'exact' });
  if (type === 'image') {
    query = query.ilike('mime', 'image/%');
  } else if (type === 'document') {
    query = query.not('mime', 'ilike', 'image/%');
  }
  if (q && q.trim()) {
    query = query.ilike('file_name', `%${q.trim()}%`);
  }

  query = query.order('created_at', { ascending: false }).range(from, to);
  const { data, error, count } = await query;
  if (error) throw error;

  return {
    items: data || [],
    total: count || 0,
    page: safePage,
    limit: safeLimit,
    totalPages: Math.max(1, Math.ceil((count || 0) / safeLimit)),
  };
}

async function deleteMedia(id, userId = null) {
  const admin = getSupabaseAdmin();
  const { data: row } = await admin.from('media').select('*').eq('id', id).maybeSingle();
  if (!row) return;

  if (row.path) {
    await admin.storage.from(env.SUPABASE_STORAGE_BUCKET).remove([row.path]).catch(() => {});
  }
  const { error } = await admin.from('media').delete().eq('id', id);
  if (error) throw error;

  await logActivity({ userId, action: 'delete', entity: 'media', entityId: id, details: { file_name: row.file_name } });
}

module.exports = {
  validateUploadFile,
  uploadToStorage,
  listMedia,
  deleteMedia,
};

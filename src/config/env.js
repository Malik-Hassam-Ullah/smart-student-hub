const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const env = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  PORT: Number(process.env.PORT || 3000),
  APP_URL: (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, ''),
  SESSION_SECRET: process.env.SESSION_SECRET || 'dev-session-secret-change-me-in-production-32chars',
  CSRF_SECRET: process.env.CSRF_SECRET || 'dev-csrf-secret-change-me-in-production-32chars',
  SUPABASE_URL: (process.env.SUPABASE_URL || '').trim(),
  SUPABASE_ANON_KEY: (process.env.SUPABASE_ANON_KEY || '').trim(),
  SUPABASE_SERVICE_ROLE_KEY: (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim(),
  SUPABASE_STORAGE_BUCKET: (process.env.SUPABASE_STORAGE_BUCKET || 'uploads').trim(),
  COOKIE_SECURE: process.env.COOKIE_SECURE === 'true',
  SMTP_HOST: (process.env.SMTP_HOST || '').trim(),
  SMTP_PORT: Number(process.env.SMTP_PORT || 587),
  SMTP_SECURE: process.env.SMTP_SECURE === 'true',
  SMTP_USER: (process.env.SMTP_USER || '').trim(),
  SMTP_PASS: (process.env.SMTP_PASS || '').trim(),
  SMTP_FROM: (process.env.SMTP_FROM || 'Study Hub <noreply@studyhub.pk>').trim(),
  ADMIN_NOTIFY_EMAIL: (process.env.ADMIN_NOTIFY_EMAIL || '').trim(),
};

function isSupabaseConfigured() {
  return Boolean(
    env.SUPABASE_URL &&
      env.SUPABASE_ANON_KEY &&
      env.SUPABASE_SERVICE_ROLE_KEY &&
      !env.SUPABASE_URL.includes('your-project-id')
  );
}

module.exports = { env, isSupabaseConfigured };

-- ============================================================
-- Study Hub - Complete Supabase PostgreSQL Schema
-- Paste this entire file into Supabase SQL Editor and run once.
-- ============================================================

-- Extensions
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ============================================================
-- 1. Helper Functions (Timestamp trigger)
-- ============================================================
CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- ============================================================
-- 2. Tables
-- ============================================================

-- Profiles (linked 1:1 with auth.users)
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT,
  full_name TEXT NOT NULL DEFAULT 'Student',
  avatar_url TEXT DEFAULT '',
  role TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('admin', 'editor', 'student')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles(role);
CREATE INDEX IF NOT EXISTS idx_profiles_email ON public.profiles(email);

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- Auto-create profile when user signs up in Supabase Auth
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name, avatar_url, role)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NULLIF(TRIM(NEW.raw_user_meta_data->>'full_name'), ''), split_part(COALESCE(NEW.email, 'student'), '@', 1)),
    COALESCE(NEW.raw_user_meta_data->>'avatar_url', ''),
    'student'
  )
  ON CONFLICT (id) DO UPDATE SET
    email = EXCLUDED.email;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Categories (resource & blog)
CREATE TABLE IF NOT EXISTS public.categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  type TEXT NOT NULL CHECK (type IN ('resource', 'blog')),
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  description TEXT DEFAULT '',
  icon TEXT DEFAULT 'folder',
  parent_id UUID REFERENCES public.categories(id) ON DELETE SET NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (type, slug)
);

CREATE INDEX IF NOT EXISTS idx_categories_type_sort ON public.categories(type, sort_order, name);

-- Academic Programs
CREATE TABLE IF NOT EXISTS public.programs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  level TEXT DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_programs_sort ON public.programs(sort_order, name);

-- Resources (optimized for 10,000+ rows)
CREATE TABLE IF NOT EXISTS public.resources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category TEXT NOT NULL,
  category_id UUID REFERENCES public.categories(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  program_id UUID REFERENCES public.programs(id) ON DELETE SET NULL,
  course_code TEXT DEFAULT '',
  semester TEXT DEFAULT '',
  level TEXT DEFAULT '',
  format TEXT NOT NULL DEFAULT 'PDF',
  assignment_no TEXT NOT NULL DEFAULT '',
  medium TEXT NOT NULL DEFAULT 'English',
  file_size_label TEXT NOT NULL DEFAULT '',
  description TEXT DEFAULT '',
  file_url TEXT DEFAULT '',
  file_path TEXT DEFAULT '',
  thumbnail_url TEXT DEFAULT '',
  video_url TEXT DEFAULT '',
  downloads BIGINT NOT NULL DEFAULT 0,
  views BIGINT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'trash')),
  author_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  search_vector TSVECTOR GENERATED ALWAYS AS (
    setweight(to_tsvector('english', COALESCE(title, '')), 'A') ||
    setweight(to_tsvector('simple', COALESCE(course_code, '')), 'A') ||
    setweight(to_tsvector('english', COALESCE(description, '')), 'B')
  ) STORED,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_resources_search_gin ON public.resources USING GIN (search_vector);
CREATE INDEX IF NOT EXISTS idx_resources_title_trgm ON public.resources USING GIN (title gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_resources_category ON public.resources(category);
CREATE INDEX IF NOT EXISTS idx_resources_course_code ON public.resources(course_code);
CREATE INDEX IF NOT EXISTS idx_resources_program_id ON public.resources(program_id);
CREATE INDEX IF NOT EXISTS idx_resources_semester ON public.resources(semester);
CREATE INDEX IF NOT EXISTS idx_resources_status_created ON public.resources(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_resources_downloads ON public.resources(downloads DESC);
CREATE INDEX IF NOT EXISTS idx_resources_format ON public.resources(format);
CREATE INDEX IF NOT EXISTS idx_resources_medium ON public.resources(medium);

DROP TRIGGER IF EXISTS trg_resources_updated_at ON public.resources;
CREATE TRIGGER trg_resources_updated_at
  BEFORE UPDATE ON public.resources
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- Quizzes
CREATE TABLE IF NOT EXISTS public.quizzes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  course_code TEXT DEFAULT '',
  program_id UUID REFERENCES public.programs(id) ON DELETE SET NULL,
  description TEXT DEFAULT '',
  time_limit_min INTEGER NOT NULL DEFAULT 0,
  pass_percent INTEGER NOT NULL DEFAULT 50,
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'trash')),
  author_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_quizzes_status_created ON public.quizzes(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_quizzes_course_code ON public.quizzes(course_code);
CREATE INDEX IF NOT EXISTS idx_quizzes_program_id ON public.quizzes(program_id);

DROP TRIGGER IF EXISTS trg_quizzes_updated_at ON public.quizzes;
CREATE TRIGGER trg_quizzes_updated_at
  BEFORE UPDATE ON public.quizzes
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- Quiz Questions (correct answer & explanation kept server-side until submission)
CREATE TABLE IF NOT EXISTS public.questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quiz_id UUID NOT NULL REFERENCES public.quizzes(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  option_a TEXT NOT NULL,
  option_b TEXT NOT NULL,
  option_c TEXT DEFAULT '',
  option_d TEXT DEFAULT '',
  correct TEXT NOT NULL CHECK (correct IN ('a', 'b', 'c', 'd')),
  explanation TEXT DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_questions_quiz_sort ON public.questions(quiz_id, sort_order);

-- Quiz Attempts
CREATE TABLE IF NOT EXISTS public.attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quiz_id UUID NOT NULL REFERENCES public.quizzes(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  score INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  percentage NUMERIC(5,2) NOT NULL DEFAULT 0,
  passed BOOLEAN NOT NULL DEFAULT FALSE,
  answers JSONB NOT NULL DEFAULT '[]'::jsonb,
  time_taken_sec INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_attempts_quiz_leaderboard ON public.attempts(quiz_id, score DESC, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_attempts_user ON public.attempts(user_id, created_at DESC);

-- Blog Posts
CREATE TABLE IF NOT EXISTS public.posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  content TEXT NOT NULL DEFAULT '',
  excerpt TEXT DEFAULT '',
  cover_url TEXT DEFAULT '',
  category_id UUID REFERENCES public.categories(id) ON DELETE SET NULL,
  tags TEXT[] NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'trash')),
  meta_title TEXT DEFAULT '',
  meta_description TEXT DEFAULT '',
  author_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  published_at TIMESTAMPTZ DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_posts_status_pub ON public.posts(status, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_category ON public.posts(category_id);
CREATE INDEX IF NOT EXISTS idx_posts_tags_gin ON public.posts USING GIN (tags);

DROP TRIGGER IF EXISTS trg_posts_updated_at ON public.posts;
CREATE TRIGGER trg_posts_updated_at
  BEFORE UPDATE ON public.posts
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- Static Pages
CREATE TABLE IF NOT EXISTS public.pages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  content TEXT NOT NULL DEFAULT '',
  meta_title TEXT DEFAULT '',
  meta_description TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'trash')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pages_slug_status ON public.pages(slug, status);

DROP TRIGGER IF EXISTS trg_pages_updated_at ON public.pages;
CREATE TRIGGER trg_pages_updated_at
  BEFORE UPDATE ON public.pages
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- Comments (home, post, resource)
CREATE TABLE IF NOT EXISTS public.comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_type TEXT NOT NULL CHECK (parent_type IN ('home', 'post', 'resource')),
  parent_id UUID,
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  body TEXT NOT NULL,
  reply_body TEXT DEFAULT '',
  reply_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'spam', 'trash')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_comments_lookup ON public.comments(parent_type, parent_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_comments_status ON public.comments(status, created_at DESC);

-- Contact Form Messages
CREATE TABLE IF NOT EXISTS public.contact_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  subject TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_contact_messages_read ON public.contact_messages(is_read, created_at DESC);

-- Navigation Menus
CREATE TABLE IF NOT EXISTS public.menus (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  location TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.menu_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  menu_id UUID NOT NULL REFERENCES public.menus(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  url TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT '_self',
  parent_id UUID REFERENCES public.menu_items(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_menu_items_menu_sort ON public.menu_items(menu_id, sort_order);

-- Site Settings (key/value JSONB)
CREATE TABLE IF NOT EXISTS public.settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_settings_updated_at ON public.settings;
CREATE TRIGGER trg_settings_updated_at
  BEFORE UPDATE ON public.settings
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- Media Library
CREATE TABLE IF NOT EXISTS public.media (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  file_name TEXT NOT NULL,
  path TEXT NOT NULL,
  url TEXT NOT NULL,
  mime TEXT NOT NULL DEFAULT 'application/octet-stream',
  size BIGINT NOT NULL DEFAULT 0,
  uploaded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_media_created ON public.media(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_media_mime ON public.media(mime);

-- Admin Activity Log
CREATE TABLE IF NOT EXISTS public.activity_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT DEFAULT '',
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_activity_log_created ON public.activity_log(created_at DESC);

-- Daily Metrics for Admin 30-day Chart
CREATE TABLE IF NOT EXISTS public.daily_metrics (
  day DATE PRIMARY KEY DEFAULT CURRENT_DATE,
  views BIGINT NOT NULL DEFAULT 0,
  downloads BIGINT NOT NULL DEFAULT 0
);

-- ============================================================
-- 3. Role Helpers & Atomic RPCs
-- ============================================================

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin' AND is_active = TRUE
  );
$$;

CREATE OR REPLACE FUNCTION public.is_admin_or_editor()
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role IN ('admin', 'editor') AND is_active = TRUE
  );
$$;

CREATE OR REPLACE FUNCTION public.increment_resource_views(p_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.resources SET views = views + 1 WHERE id = p_id;
  INSERT INTO public.daily_metrics (day, views, downloads)
  VALUES (CURRENT_DATE, 1, 0)
  ON CONFLICT (day) DO UPDATE SET views = public.daily_metrics.views + 1;
END;
$$;

CREATE OR REPLACE FUNCTION public.increment_resource_downloads(p_id UUID)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  new_count BIGINT;
BEGIN
  UPDATE public.resources SET downloads = downloads + 1 WHERE id = p_id
  RETURNING downloads INTO new_count;

  INSERT INTO public.daily_metrics (day, views, downloads)
  VALUES (CURRENT_DATE, 0, 1)
  ON CONFLICT (day) DO UPDATE SET downloads = public.daily_metrics.downloads + 1;

  RETURN COALESCE(new_count, 0);
END;
$$;

-- ============================================================
-- 4. Row Level Security (RLS)
-- ============================================================

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.programs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.resources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quizzes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contact_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menus ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_metrics ENABLE ROW LEVEL SECURITY;

-- Profiles
DROP POLICY IF EXISTS "profiles_select_own_or_admin" ON public.profiles;
CREATE POLICY "profiles_select_own_or_admin" ON public.profiles
  FOR SELECT USING (auth.uid() = id OR public.is_admin());

DROP POLICY IF EXISTS "profiles_update_own" ON public.profiles;
CREATE POLICY "profiles_update_own" ON public.profiles
  FOR UPDATE USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id AND role = (SELECT role FROM public.profiles WHERE id = auth.uid()));

DROP POLICY IF EXISTS "profiles_admin_all" ON public.profiles;
CREATE POLICY "profiles_admin_all" ON public.profiles
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Categories & Programs (public read, admin/editor manage)
DROP POLICY IF EXISTS "categories_public_read" ON public.categories;
CREATE POLICY "categories_public_read" ON public.categories FOR SELECT USING (TRUE);
DROP POLICY IF EXISTS "categories_staff_write" ON public.categories;
CREATE POLICY "categories_staff_write" ON public.categories
  FOR ALL USING (public.is_admin_or_editor()) WITH CHECK (public.is_admin_or_editor());

DROP POLICY IF EXISTS "programs_public_read" ON public.programs;
CREATE POLICY "programs_public_read" ON public.programs FOR SELECT USING (TRUE);
DROP POLICY IF EXISTS "programs_staff_write" ON public.programs;
CREATE POLICY "programs_staff_write" ON public.programs
  FOR ALL USING (public.is_admin_or_editor()) WITH CHECK (public.is_admin_or_editor());

-- Resources
DROP POLICY IF EXISTS "resources_public_read_published" ON public.resources;
CREATE POLICY "resources_public_read_published" ON public.resources
  FOR SELECT USING (status = 'published' OR public.is_admin_or_editor());
DROP POLICY IF EXISTS "resources_staff_write" ON public.resources;
CREATE POLICY "resources_staff_write" ON public.resources
  FOR ALL USING (public.is_admin_or_editor()) WITH CHECK (public.is_admin_or_editor());

-- Quizzes
DROP POLICY IF EXISTS "quizzes_public_read_published" ON public.quizzes;
CREATE POLICY "quizzes_public_read_published" ON public.quizzes
  FOR SELECT USING (status = 'published' OR public.is_admin_or_editor());
DROP POLICY IF EXISTS "quizzes_staff_write" ON public.quizzes;
CREATE POLICY "quizzes_staff_write" ON public.quizzes
  FOR ALL USING (public.is_admin_or_editor()) WITH CHECK (public.is_admin_or_editor());

-- Questions (strictly staff-only via RLS; server uses service role to serve sanitized options & grade)
DROP POLICY IF EXISTS "questions_staff_only" ON public.questions;
CREATE POLICY "questions_staff_only" ON public.questions
  FOR ALL USING (public.is_admin_or_editor()) WITH CHECK (public.is_admin_or_editor());

-- Attempts (users read/insert own; staff read all)
DROP POLICY IF EXISTS "attempts_select_own_or_staff" ON public.attempts;
CREATE POLICY "attempts_select_own_or_staff" ON public.attempts
  FOR SELECT USING (auth.uid() = user_id OR public.is_admin_or_editor());
DROP POLICY IF EXISTS "attempts_insert_own" ON public.attempts;
CREATE POLICY "attempts_insert_own" ON public.attempts
  FOR INSERT WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "attempts_staff_manage" ON public.attempts;
CREATE POLICY "attempts_staff_manage" ON public.attempts
  FOR ALL USING (public.is_admin_or_editor()) WITH CHECK (public.is_admin_or_editor());

-- Posts & Pages
DROP POLICY IF EXISTS "posts_public_read_published" ON public.posts;
CREATE POLICY "posts_public_read_published" ON public.posts
  FOR SELECT USING (status = 'published' OR public.is_admin_or_editor());
DROP POLICY IF EXISTS "posts_staff_write" ON public.posts;
CREATE POLICY "posts_staff_write" ON public.posts
  FOR ALL USING (public.is_admin_or_editor()) WITH CHECK (public.is_admin_or_editor());

DROP POLICY IF EXISTS "pages_public_read_published" ON public.pages;
CREATE POLICY "pages_public_read_published" ON public.pages
  FOR SELECT USING (status = 'published' OR public.is_admin_or_editor());
DROP POLICY IF EXISTS "pages_staff_write" ON public.pages;
CREATE POLICY "pages_staff_write" ON public.pages
  FOR ALL USING (public.is_admin_or_editor()) WITH CHECK (public.is_admin_or_editor());

-- Comments
DROP POLICY IF EXISTS "comments_public_read_approved" ON public.comments;
CREATE POLICY "comments_public_read_approved" ON public.comments
  FOR SELECT USING (status = 'approved' OR auth.uid() = user_id OR public.is_admin_or_editor());
DROP POLICY IF EXISTS "comments_auth_insert" ON public.comments;
CREATE POLICY "comments_auth_insert" ON public.comments
  FOR INSERT WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "comments_own_delete" ON public.comments;
CREATE POLICY "comments_own_delete" ON public.comments
  FOR DELETE USING (auth.uid() = user_id OR public.is_admin_or_editor());
DROP POLICY IF EXISTS "comments_staff_manage" ON public.comments;
CREATE POLICY "comments_staff_manage" ON public.comments
  FOR ALL USING (public.is_admin_or_editor()) WITH CHECK (public.is_admin_or_editor());

-- Contact Messages
DROP POLICY IF EXISTS "contact_public_insert" ON public.contact_messages;
CREATE POLICY "contact_public_insert" ON public.contact_messages
  FOR INSERT WITH CHECK (TRUE);
DROP POLICY IF EXISTS "contact_staff_manage" ON public.contact_messages;
CREATE POLICY "contact_staff_manage" ON public.contact_messages
  FOR ALL USING (public.is_admin_or_editor()) WITH CHECK (public.is_admin_or_editor());

-- Menus & Menu Items
DROP POLICY IF EXISTS "menus_public_read" ON public.menus;
CREATE POLICY "menus_public_read" ON public.menus FOR SELECT USING (TRUE);
DROP POLICY IF EXISTS "menus_staff_write" ON public.menus;
CREATE POLICY "menus_staff_write" ON public.menus
  FOR ALL USING (public.is_admin_or_editor()) WITH CHECK (public.is_admin_or_editor());

DROP POLICY IF EXISTS "menu_items_public_read" ON public.menu_items;
CREATE POLICY "menu_items_public_read" ON public.menu_items FOR SELECT USING (TRUE);
DROP POLICY IF EXISTS "menu_items_staff_write" ON public.menu_items;
CREATE POLICY "menu_items_staff_write" ON public.menu_items
  FOR ALL USING (public.is_admin_or_editor()) WITH CHECK (public.is_admin_or_editor());

-- Settings (public read for non-sensitive site settings, admin-only write)
DROP POLICY IF EXISTS "settings_public_read" ON public.settings;
CREATE POLICY "settings_public_read" ON public.settings FOR SELECT USING (TRUE);
DROP POLICY IF EXISTS "settings_admin_write" ON public.settings;
CREATE POLICY "settings_admin_write" ON public.settings
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Media, Activity Log, Daily Metrics
DROP POLICY IF EXISTS "media_public_read" ON public.media;
CREATE POLICY "media_public_read" ON public.media FOR SELECT USING (TRUE);
DROP POLICY IF EXISTS "media_staff_write" ON public.media;
CREATE POLICY "media_staff_write" ON public.media
  FOR ALL USING (public.is_admin_or_editor()) WITH CHECK (public.is_admin_or_editor());

DROP POLICY IF EXISTS "activity_log_staff_read" ON public.activity_log;
CREATE POLICY "activity_log_staff_read" ON public.activity_log
  FOR SELECT USING (public.is_admin_or_editor());
DROP POLICY IF EXISTS "activity_log_staff_insert" ON public.activity_log;
CREATE POLICY "activity_log_staff_insert" ON public.activity_log
  FOR INSERT WITH CHECK (public.is_admin_or_editor());

DROP POLICY IF EXISTS "daily_metrics_staff_read" ON public.daily_metrics;
CREATE POLICY "daily_metrics_staff_read" ON public.daily_metrics
  FOR SELECT USING (public.is_admin_or_editor());

-- ============================================================
-- 5. Supabase Storage Bucket ('uploads')
-- ============================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'uploads',
  'uploads',
  TRUE,
  52428800,
  ARRAY[
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/zip',
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'image/svg+xml'
  ]
)
ON CONFLICT (id) DO NOTHING;

-- Storage RLS policies
DROP POLICY IF EXISTS "uploads_public_read" ON storage.objects;
CREATE POLICY "uploads_public_read" ON storage.objects
  FOR SELECT USING (bucket_id = 'uploads');

DROP POLICY IF EXISTS "uploads_staff_insert" ON storage.objects;
CREATE POLICY "uploads_staff_insert" ON storage.objects
  FOR INSERT WITH CHECK (bucket_id = 'uploads' AND public.is_admin_or_editor());

DROP POLICY IF EXISTS "uploads_staff_delete" ON storage.objects;
CREATE POLICY "uploads_staff_delete" ON storage.objects
  FOR DELETE USING (bucket_id = 'uploads' AND public.is_admin_or_editor());

-- ============================================================
-- 6. Explicit Role Grants (Required for Supabase API roles)
-- ============================================================
GRANT USAGE ON SCHEMA public TO postgres, anon, authenticated, service_role;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO postgres, service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO postgres, service_role;
GRANT ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public TO postgres, service_role;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.profiles, public.attempts, public.comments, public.contact_messages TO authenticated;
GRANT INSERT ON public.contact_messages TO anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_admin_or_editor() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.increment_resource_views(UUID) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.increment_resource_downloads(UUID) TO anon, authenticated, service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO postgres, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres, service_role;

-- ============================================================
-- 7. Upgrade Tables (Bookmarks, Requests, Announcements, Search Logs)
-- ============================================================
CREATE TABLE IF NOT EXISTS public.bookmarks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  item_type TEXT NOT NULL CHECK (item_type IN ('resource', 'quiz')),
  item_id UUID NOT NULL,
  progress_status TEXT NOT NULL DEFAULT 'todo' CHECK (progress_status IN ('todo', 'in_progress', 'completed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, item_type, item_id)
);
CREATE INDEX IF NOT EXISTS idx_bookmarks_user ON public.bookmarks(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.resource_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_code TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'solved-assignments',
  program_id UUID REFERENCES public.programs(id) ON DELETE SET NULL,
  notes TEXT NOT NULL DEFAULT '',
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  upvotes INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'fulfilled', 'closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_resource_requests_status_votes ON public.resource_requests(status, upvotes DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS public.request_upvotes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES public.resource_requests(id) ON DELETE CASCADE,
  voter_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (request_id, voter_key)
);

CREATE TABLE IF NOT EXISTS public.announcements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  badge_text TEXT NOT NULL DEFAULT 'Notice',
  link_url TEXT NOT NULL DEFAULT '',
  variant TEXT NOT NULL DEFAULT 'info' CHECK (variant IN ('info', 'urgent', 'success')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  expires_at TIMESTAMPTZ,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_announcements_active ON public.announcements(is_active, sort_order, created_at DESC);

CREATE TABLE IF NOT EXISTS public.search_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  query TEXT NOT NULL,
  results_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_search_logs_zero ON public.search_logs(results_count, created_at DESC);

CREATE OR REPLACE FUNCTION public.increment_request_upvote(p_request_id UUID, p_voter_key TEXT)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE new_votes INTEGER;
BEGIN
  INSERT INTO public.request_upvotes (request_id, voter_key)
  VALUES (p_request_id, p_voter_key)
  ON CONFLICT (request_id, voter_key) DO NOTHING;
  IF FOUND THEN
    UPDATE public.resource_requests SET upvotes = upvotes + 1 WHERE id = p_request_id RETURNING upvotes INTO new_votes;
  ELSE
    SELECT upvotes INTO new_votes FROM public.resource_requests WHERE id = p_request_id;
  END IF;
  RETURN COALESCE(new_votes, 0);
END;
$$;

ALTER TABLE public.bookmarks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.resource_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.request_upvotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.search_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "bookmarks_own_all" ON public.bookmarks;
CREATE POLICY "bookmarks_own_all" ON public.bookmarks FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "requests_public_read" ON public.resource_requests;
CREATE POLICY "requests_public_read" ON public.resource_requests FOR SELECT USING (TRUE);
DROP POLICY IF EXISTS "requests_public_insert" ON public.resource_requests;
CREATE POLICY "requests_public_insert" ON public.resource_requests FOR INSERT WITH CHECK (TRUE);
DROP POLICY IF EXISTS "requests_staff_manage" ON public.resource_requests;
CREATE POLICY "requests_staff_manage" ON public.resource_requests FOR ALL USING (public.is_admin_or_editor()) WITH CHECK (public.is_admin_or_editor());
DROP POLICY IF EXISTS "request_upvotes_public_read" ON public.request_upvotes;
CREATE POLICY "request_upvotes_public_read" ON public.request_upvotes FOR SELECT USING (TRUE);
DROP POLICY IF EXISTS "announcements_public_read" ON public.announcements;
CREATE POLICY "announcements_public_read" ON public.announcements FOR SELECT USING (is_active = TRUE OR public.is_admin_or_editor());
DROP POLICY IF EXISTS "announcements_staff_manage" ON public.announcements;
CREATE POLICY "announcements_staff_manage" ON public.announcements FOR ALL USING (public.is_admin_or_editor()) WITH CHECK (public.is_admin_or_editor());
DROP POLICY IF EXISTS "search_logs_staff_read" ON public.search_logs;
CREATE POLICY "search_logs_staff_read" ON public.search_logs FOR SELECT USING (public.is_admin_or_editor());

GRANT ALL PRIVILEGES ON public.bookmarks, public.resource_requests, public.request_upvotes, public.announcements, public.search_logs TO postgres, service_role;
GRANT SELECT ON public.resource_requests, public.announcements TO anon, authenticated;
GRANT INSERT ON public.resource_requests TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.bookmarks TO authenticated;
GRANT EXECUTE ON FUNCTION public.increment_request_upvote(UUID, TEXT) TO anon, authenticated, service_role;

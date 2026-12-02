-- ============================================================
-- Study Hub - Competitive Upgrade Migration (Phases 1-4)
-- Adds resource format/medium metadata, bookmarks, resource
-- requests + upvotes, announcements, and search demand logs.
-- ============================================================

-- 1. Enrich resources table with Format, Assignment #, Medium, File Size
ALTER TABLE public.resources
  ADD COLUMN IF NOT EXISTS format TEXT NOT NULL DEFAULT 'PDF',
  ADD COLUMN IF NOT EXISTS assignment_no TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS medium TEXT NOT NULL DEFAULT 'English',
  ADD COLUMN IF NOT EXISTS file_size_label TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_resources_format ON public.resources(format);
CREATE INDEX IF NOT EXISTS idx_resources_medium ON public.resources(medium);

-- 2. Student Bookmarks / My Study Folder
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

-- 3. Missing Resource Requests & Upvotes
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

-- 4. University Notice Board / Announcements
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

-- 5. Search Demand Logs (tracks 0-result queries for Admin insights)
CREATE TABLE IF NOT EXISTS public.search_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  query TEXT NOT NULL,
  results_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_search_logs_zero ON public.search_logs(results_count, created_at DESC);

-- 6. Atomic Upvote RPC
CREATE OR REPLACE FUNCTION public.increment_request_upvote(p_request_id UUID, p_voter_key TEXT)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  new_votes INTEGER;
BEGIN
  INSERT INTO public.request_upvotes (request_id, voter_key)
  VALUES (p_request_id, p_voter_key)
  ON CONFLICT (request_id, voter_key) DO NOTHING;

  IF FOUND THEN
    UPDATE public.resource_requests
    SET upvotes = upvotes + 1
    WHERE id = p_request_id
    RETURNING upvotes INTO new_votes;
  ELSE
    SELECT upvotes INTO new_votes
    FROM public.resource_requests
    WHERE id = p_request_id;
  END IF;

  RETURN COALESCE(new_votes, 0);
END;
$$;

-- 7. Row Level Security
ALTER TABLE public.bookmarks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.resource_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.request_upvotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.search_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "bookmarks_own_all" ON public.bookmarks;
CREATE POLICY "bookmarks_own_all" ON public.bookmarks
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "requests_public_read" ON public.resource_requests;
CREATE POLICY "requests_public_read" ON public.resource_requests FOR SELECT USING (TRUE);
DROP POLICY IF EXISTS "requests_public_insert" ON public.resource_requests;
CREATE POLICY "requests_public_insert" ON public.resource_requests FOR INSERT WITH CHECK (TRUE);
DROP POLICY IF EXISTS "requests_staff_manage" ON public.resource_requests;
CREATE POLICY "requests_staff_manage" ON public.resource_requests
  FOR ALL USING (public.is_admin_or_editor()) WITH CHECK (public.is_admin_or_editor());

DROP POLICY IF EXISTS "request_upvotes_public_read" ON public.request_upvotes;
CREATE POLICY "request_upvotes_public_read" ON public.request_upvotes FOR SELECT USING (TRUE);

DROP POLICY IF EXISTS "announcements_public_read" ON public.announcements;
CREATE POLICY "announcements_public_read" ON public.announcements
  FOR SELECT USING (is_active = TRUE OR public.is_admin_or_editor());
DROP POLICY IF EXISTS "announcements_staff_manage" ON public.announcements;
CREATE POLICY "announcements_staff_manage" ON public.announcements
  FOR ALL USING (public.is_admin_or_editor()) WITH CHECK (public.is_admin_or_editor());

DROP POLICY IF EXISTS "search_logs_staff_read" ON public.search_logs;
CREATE POLICY "search_logs_staff_read" ON public.search_logs
  FOR SELECT USING (public.is_admin_or_editor());

-- 8. Role Grants
GRANT ALL PRIVILEGES ON public.bookmarks, public.resource_requests, public.request_upvotes, public.announcements, public.search_logs TO postgres, service_role;
GRANT SELECT ON public.resource_requests, public.announcements TO anon, authenticated;
GRANT INSERT ON public.resource_requests TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.bookmarks TO authenticated;
GRANT EXECUTE ON FUNCTION public.increment_request_upvote(UUID, TEXT) TO anon, authenticated, service_role;

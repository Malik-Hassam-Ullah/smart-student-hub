-- ============================================================
-- Study Hub - Optional SQL Seed (Categories, Programs, Settings, Menus, Static Pages)
-- Note: For full sample data including resources, quizzes, and blog posts,
-- run: npm run seed
-- ============================================================

-- Resource Categories (All 9 Required Categories)
INSERT INTO public.categories (type, name, slug, description, icon, sort_order) VALUES
  ('resource', 'Solved Assignments', 'solved-assignments', 'Free solved assignments for Autumn and Spring semesters across all programs.', 'file-text', 1),
  ('resource', 'Books and Key Books', 'books-key-books', 'Official textbooks, study guides, and solved key books in PDF format.', 'book-open', 2),
  ('resource', 'Past Papers', 'past-papers', 'Previous years exam question papers and model papers for exam preparation.', 'clipboard', 3),
  ('resource', 'Video / Slides Lectures', 'video-lectures', 'Recorded lectures, workshop slides, and topic walkthroughs.', 'video', 4),
  ('resource', 'Lesson Plans', 'lesson-plans', '40-minute and model lesson plans for B.Ed and ADE teaching practice.', 'layers', 5),
  ('resource', 'Solved Thesis and Teaching Practice', 'solved-thesis', 'Research proposals, 8613 thesis guides, and teaching practice manuals.', 'award', 6),
  ('resource', 'Admissions', 'admissions', 'Program schedules, fee structures, eligibility criteria, and admission guides.', 'compass', 7),
  ('resource', 'Results', 'results', 'Semester result updates, checking guides, and CMS portal instructions.', 'check-circle', 8),
  ('resource', 'Application Forms', 'application-forms', 'Downloadable forms for degree verification, rechecking, migration, and challans.', 'file-plus', 9)
ON CONFLICT (type, slug) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  icon = EXCLUDED.icon,
  sort_order = EXCLUDED.sort_order;

-- Blog Categories
INSERT INTO public.categories (type, name, slug, description, icon, sort_order) VALUES
  ('blog', 'Study Guides', 'study-guides', 'Tips, exam strategies, and assignment formatting guides.', 'book', 1),
  ('blog', 'University Updates', 'university-updates', 'Latest announcements on workshops, exams, and admissions.', 'bell', 2),
  ('blog', 'Teaching Practice', 'teaching-practice', 'Guides for B.Ed workshops, lesson plans, and research projects.', 'edit', 3)
ON CONFLICT (type, slug) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  sort_order = EXCLUDED.sort_order;

-- Programs
INSERT INTO public.programs (name, slug, level, sort_order) VALUES
  ('Matric (SSC)', 'matric', 'Secondary', 1),
  ('FA / I.Com (HSSC)', 'fa-icom', 'Intermediate', 2),
  ('BA / Associate Degree (ADA)', 'ba-ada', 'Bachelor', 3),
  ('ADE (Associate Degree in Education)', 'ade', 'Associate', 4),
  ('B.Ed (1.5 / 2.5 / 4 Years)', 'bed', 'Bachelor', 5),
  ('BS Programs', 'bs', 'Bachelor', 6),
  ('MA / M.Ed / MSc', 'ma-med', 'Master', 7)
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name,
  level = EXCLUDED.level,
  sort_order = EXCLUDED.sort_order;

-- Default Site Settings
INSERT INTO public.settings (key, value) VALUES
  ('general', '{"site_name":"Study Hub","tagline":"Free Academic Resources, Solved Assignments & Workshop Quizzes for Pakistani Students","email":"support@studyhub.pk","phone":"+92 300 0000000","whatsapp":"923000000000","address":"Islamabad, Pakistan","footer_text":"Empowering distance-learning students across Pakistan with free, verified study material.","social_facebook":"https://facebook.com","social_youtube":"https://youtube.com","social_whatsapp":"https://whatsapp.com"}'::jsonb),
  ('reading', '{"items_per_page":12,"quiz_per_page":12,"blog_per_page":9}'::jsonb),
  ('discussion', '{"comment_moderation":true,"registration_enabled":true}'::jsonb),
  ('seo', '{"default_title":"Study Hub — Free University Study Material, Solved Assignments & Quizzes","default_description":"Download free solved assignments, key books, past papers, lesson plans, thesis guides, and attempt solved workshop quizzes online.","og_image":""}'::jsonb),
  ('appearance', '{"primary_color":"#0f52ba","accent_color":"#0d9488","logo_url":"","favicon_url":"","homepage_sections":[{"id":"hero","label":"Hero Search","enabled":true},{"id":"categories","label":"What We Offer","enabled":true},{"id":"latest_resources","label":"Latest Uploads","enabled":true},{"id":"featured_quizzes","label":"Featured Quizzes","enabled":true},{"id":"latest_posts","label":"Latest Blog Posts","enabled":true},{"id":"recent_comments","label":"Community Comments","enabled":true}]}'::jsonb),
  ('scripts', '{"header_scripts":"","footer_scripts":"","maintenance_mode":false,"maintenance_message":"Study Hub is undergoing scheduled maintenance. Please check back shortly."}'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Default Menus
INSERT INTO public.menus (name, location) VALUES
  ('Main Header Menu', 'header'),
  ('Footer Quick Links', 'footer')
ON CONFLICT (location) DO NOTHING;

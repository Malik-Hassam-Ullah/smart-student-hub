process.env.NODE_ENV = 'test';
process.env.USE_MOCK_SUPABASE = 'true';

const request = require('supertest');
const { setSupabaseClients } = require('../src/config/supabase');
const { createApp } = require('../src/app');
const cache = require('../src/utils/cache');
const { RESOURCE_CATEGORIES } = require('../src/config/constants');
const { createMockSupabase } = require('./helpers/mockSupabase');

describe('Study Hub End-to-End Test Suite', () => {
  let app;
  let mock;
  let adminAgent;
  let studentAgent;
  let guestAgent;

  beforeAll(() => {
    cache.clear();
    mock = createMockSupabase();
    setSupabaseClients({ anon: mock.anon, admin: mock.admin });
    app = createApp();
    adminAgent = request.agent(app);
    studentAgent = request.agent(app);
    guestAgent = request.agent(app);
  });

  async function getCsrf(agent) {
    const res = await agent.get('/api/csrf-token');
    return res.body.data.csrfToken;
  }

  test('1. Public pages render with 200 & SEO endpoints work', async () => {
    const home = await guestAgent.get('/');
    expect(home.status).toBe(200);
    expect(home.text).toContain('Study Hub');
    expect(home.text).toContain('What We Offer');

    for (const cat of RESOURCE_CATEGORIES) {
      const catRes = await guestAgent.get(`/resources/${cat.slug}`);
      expect(catRes.status).toBe(200);
      expect(catRes.text).toContain(cat.name);
    }

    const sitemap = await guestAgent.get('/sitemap.xml');
    expect(sitemap.status).toBe(200);
    expect(sitemap.text).toContain('<urlset');
    expect(sitemap.text).toContain('/resources/solved-assignments');

    const robots = await guestAgent.get('/robots.txt');
    expect(robots.status).toBe(200);
    expect(robots.text).toContain('Disallow: /admin');

    const notFound = await guestAgent.get('/non-existent-route-xyz');
    expect(notFound.status).toBe(404);
  });

  test('2. CSRF protection blocks state-changing POST without token', async () => {
    const res = await guestAgent.post('/api/contact').send({
      name: 'Test',
      email: 'test@example.com',
      subject: 'Hello',
      message: 'Testing CSRF',
    });
    expect(res.status).toBe(403);
  });

  test('3. Student registration, login, and RBAC boundary (/admin blocked)', async () => {
    const csrf = await getCsrf(studentAgent);
    const reg = await studentAgent
      .post('/api/auth/register')
      .set('X-CSRF-Token', csrf)
      .send({
        full_name: 'Ayesha Khan',
        email: 'ayesha@example.com',
        password: 'Password123',
      });
    expect(reg.status).toBe(201);
    expect(reg.body.ok).toBe(true);

    const profile = await studentAgent.get('/profile');
    expect(profile.status).toBe(200);
    expect(profile.text).toContain('Ayesha Khan');

    // Student MUST be denied access to /admin
    const adminBlocked = await studentAgent.get('/admin');
    expect(adminBlocked.status).toBe(403);

    // Guest MUST be redirected to login for /admin
    const guestBlocked = await guestAgent.get('/admin');
    expect(guestBlocked.status).toBe(302);
    expect(guestBlocked.headers.location).toContain('/login');
  });

  test('4. Admin login, PDF upload, resource creation, download counter & search', async () => {
    const csrf = await getCsrf(adminAgent);
    const login = await adminAgent
      .post('/api/auth/login')
      .set('X-CSRF-Token', csrf)
      .send({ email: 'admin@studyhub.pk', password: 'AdminPassword123' });
    expect(login.status).toBe(200);
    expect(login.body.data.user.role).toBe('admin');

    const dash = await adminAgent.get('/admin');
    expect(dash.status).toBe(200);
    expect(dash.text).toContain('Dashboard');

    // Upload a PDF via /api/upload
    const pdfBuf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF');
    const up = await adminAgent
      .post('/api/upload')
      .set('X-CSRF-Token', csrf)
      .attach('file', pdfBuf, { filename: 'sample-8602.pdf', contentType: 'application/pdf' });
    expect(up.status).toBe(201);
    expect(up.body.ok).toBe(true);
    expect(up.body.data.url).toContain('sample-8602.pdf'.slice(0, 0) || 'uploads');

    // Create resource in Admin
    const createRes = await adminAgent
      .post('/admin/resources/save')
      .set('X-CSRF-Token', csrf)
      .field('title', '8602 Assessment Key Book PDF')
      .field('category', 'books-key-books')
      .field('course_code', '8602')
      .field('semester', 'Autumn 2025')
      .field('description', '<p dir="rtl" lang="ur">اردو تفصیل</p>')
      .field('file_url', up.body.data.url)
      .field('status', 'published');
    expect(createRes.status).toBe(302);

    // View detail & increment download counter
    const detail = await guestAgent.get('/resource/8602-assessment-key-book-pdf');
    expect(detail.status).toBe(200);
    expect(detail.text).toContain('8602 Assessment Key Book PDF');

    const createdItem = mock.db.resources.find((r) => r.slug === '8602-assessment-key-book-pdf');
    expect(createdItem).toBeTruthy();

    const guestCsrf = await getCsrf(guestAgent);
    const dlApi = await guestAgent
      .post(`/api/resources/${createdItem.id}/download`)
      .set('X-CSRF-Token', guestCsrf);
    expect(dlApi.status).toBe(200);
    expect(dlApi.body.data.downloads).toBe(1);

    // Search
    const searchRes = await guestAgent.get('/api/search?q=8602');
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.data.resources.length).toBeGreaterThanOrEqual(1);
  });

  test('5. Quiz creation, zero answer leak before submit, server-side grading & leaderboard', async () => {
    const csrf = await getCsrf(adminAgent);
    const questions = [
      { question: 'What is 2+2?', option_a: '3', option_b: '4', option_c: '5', option_d: '6', correct: 'b', explanation: 'Basic arithmetic: 2+2 equals 4.' },
      { question: 'Capital of Pakistan?', option_a: 'Islamabad', option_b: 'Lahore', option_c: 'Karachi', option_d: 'Quetta', correct: 'a', explanation: 'Islamabad became the capital in the 1960s.' },
    ];

    const saveQuiz = await adminAgent
      .post('/admin/quizzes/save')
      .set('X-CSRF-Token', csrf)
      .send({
        title: '8601 Sample Workshop Quiz',
        course_code: '8601',
        time_limit_min: 10,
        pass_percent: 50,
        status: 'published',
        questions_json: JSON.stringify(questions),
      });
    expect(saveQuiz.status).toBe(302);

    const quiz = mock.db.quizzes.find((q) => q.course_code === '8601');
    expect(quiz).toBeTruthy();

    // Verify public quiz attempt page NEVER leaks explanation or correct answer
    const quizHtml = await guestAgent.get(`/quiz/${quiz.slug}`);
    expect(quizHtml.status).toBe(200);
    expect(quizHtml.text).toContain('What is 2+2?');
    expect(quizHtml.text).not.toContain('Basic arithmetic: 2+2 equals 4.');

    const quizApi = await guestAgent.get(`/api/quizzes/${quiz.slug}`);
    expect(quizApi.status).toBe(200);
    expect(quizApi.body.data.questions[0].correct).toBeUndefined();
    expect(quizApi.body.data.questions[0].explanation).toBeUndefined();

    // Student submits quiz
    const stCsrf = await getCsrf(studentAgent);
    const qRows = mock.db.questions.filter((q) => q.quiz_id === quiz.id);
    const answers = {};
    answers[qRows[0].id] = 'b'; // correct
    answers[qRows[1].id] = 'a'; // correct

    const submitRes = await studentAgent
      .post(`/api/quizzes/${quiz.id}/submit`)
      .set('X-CSRF-Token', stCsrf)
      .send({ answers, time_taken_sec: 42 });
    expect(submitRes.status).toBe(200);
    expect(submitRes.body.data.score).toBe(2);
    expect(submitRes.body.data.percentage).toBe(100);
    expect(submitRes.body.data.passed).toBe(true);
    expect(submitRes.body.data.saved).toBe(true);

    // Leaderboard contains student
    const lb = await guestAgent.get(`/api/quizzes/${quiz.id}/leaderboard`);
    expect(lb.status).toBe(200);
    expect(lb.body.data.length).toBe(1);
    expect(lb.body.data[0].score).toBe(2);
  });

  test('6. Comments moderation, blog posts, menus, and settings work end to end', async () => {
    const stCsrf = await getCsrf(studentAgent);
    const postComment = await studentAgent
      .post('/api/comments')
      .set('X-CSRF-Token', stCsrf)
      .send({ parent_type: 'home', body: 'Very helpful solved assignments!' });
    expect(postComment.status).toBe(201);
    expect(postComment.body.data.pendingModeration).toBe(true);
    const commentId = postComment.body.data.comment.id;

    // Guest should NOT see pending comment yet
    const beforeApprove = await guestAgent.get('/api/comments?parent_type=home');
    expect(beforeApprove.body.data.items.length).toBe(0);

    // Admin approves comment
    const admCsrf = await getCsrf(adminAgent);
    const approveRes = await adminAgent
      .post(`/admin/comments/${commentId}/action`)
      .set('X-CSRF-Token', admCsrf)
      .send({ action: 'approved' });
    expect(approveRes.status).toBe(302);

    const afterApprove = await guestAgent.get('/api/comments?parent_type=home');
    expect(afterApprove.body.data.items.length).toBe(1);

    // Admin creates a blog post (testing XSS sanitization too)
    const createPost = await adminAgent
      .post('/admin/posts/save')
      .set('X-CSRF-Token', admCsrf)
      .field('title', 'Exam Prep Tips 2025')
      .field('content', '<p>Study daily!</p><script>alert("xss")</script>')
      .field('excerpt', 'Exam prep guide')
      .field('tags', 'exams, guide')
      .field('status', 'published');
    expect(createPost.status).toBe(302);

    const blogPage = await guestAgent.get('/blog/exam-prep-tips-2025');
    expect(blogPage.status).toBe(200);
    expect(blogPage.text).toContain('Study daily!');
    expect(blogPage.text).not.toContain('<script>alert("xss")</script>');

    // Admin edits header menu
    const saveMenu = await adminAgent
      .post('/admin/appearance/menus/save')
      .set('X-CSRF-Token', admCsrf)
      .send({
        location: 'header',
        items_json: JSON.stringify([
          { label: 'Home', url: '/', target: '_self' },
          { label: 'Lesson Plans', url: '/resources/lesson-plans', target: '_self' },
        ]),
      });
    expect(saveMenu.status).toBe(302);

    // Admin updates site setting
    const saveSettings = await adminAgent
      .post('/admin/settings/save')
      .set('X-CSRF-Token', admCsrf)
      .send({
        site_name: 'Pak Study Hub',
        tagline: 'Updated Tagline',
        items_per_page: 12,
        quiz_per_page: 12,
        blog_per_page: 9,
        comment_moderation: 'on',
        registration_enabled: 'on',
      });
    expect(saveSettings.status).toBe(302);

    const updatedHome = await guestAgent.get('/');
    expect(updatedHome.text).toContain('Pak Study Hub');
    expect(updatedHome.text).toContain('Lesson Plans');
  });

  test('7. All 12 WordPress-style admin sections render cleanly without errors', async () => {
    const adminPages = [
      '/admin',
      '/admin/resources',
      '/admin/resources/new',
      '/admin/resources/import',
      '/admin/quizzes',
      '/admin/quizzes/new',
      '/admin/posts',
      '/admin/posts/new',
      '/admin/pages',
      '/admin/pages/new',
      '/admin/media',
      '/admin/comments',
      '/admin/users',
      '/admin/messages',
      '/admin/appearance',
      '/admin/settings',
      '/admin/tools',
    ];
    for (const p of adminPages) {
      const r = await adminAgent.get(p);
      expect(r.status).toBe(200);
    }
  });

  test('8. Contact form saves message & admin can read, plus bulk import & exports work', async () => {
    const guestCsrf = await getCsrf(guestAgent);
    const contactRes = await guestAgent
      .post('/contact')
      .set('X-CSRF-Token', guestCsrf)
      .send({
        name: 'Bilal Ahmed',
        email: 'bilal@example.com',
        subject: 'Need 8608 Lesson Plans',
        message: 'Please upload 8608 Urdu lesson plans.',
      });
    expect(contactRes.status).toBe(302);

    const msgsPage = await adminAgent.get('/admin/messages');
    expect(msgsPage.status).toBe(200);
    expect(msgsPage.text).toContain('Need 8608 Lesson Plans');

    const admCsrf = await getCsrf(adminAgent);
    const bulkImport = await adminAgent
      .post('/admin/resources/import')
      .set('X-CSRF-Token', admCsrf)
      .send({
        default_category: 'past-papers',
        pasted_lines: '416 Islamiat Past Paper | past-papers | 416 | Spring 2025 | https://example.com/416.pdf | Past paper\n417 Pak Studies Paper | past-papers | 417 | Spring 2025 | https://example.com/417.pdf | Past paper',
      });
    expect(bulkImport.status).toBe(302);

    const csvRes = await adminAgent.get('/admin/tools/export/resources');
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.text).toContain('416 Islamiat Past Paper');

    const zipRes = await adminAgent.get('/admin/tools/export-zip');
    expect(zipRes.status).toBe(200);
    expect(zipRes.headers['content-type']).toContain('application/zip');
  });

  test('9. Download countdown tracking page & EN/UR language switch work', async () => {
    const dlPage = await guestAgent.get('/download/8602-assessment-key-book-pdf');
    expect(dlPage.status).toBe(200);
    expect(dlPage.text).toContain('Starting in');

    const dlGo = await guestAgent.get('/download/8602-assessment-key-book-pdf?go=1');
    expect(dlGo.status).toBe(302);

    const switchUr = await guestAgent.get('/lang/ur');
    expect(switchUr.status).toBe(302);
    const urHome = await guestAgent.get('/');
    expect(urHome.text).toContain('ہماری تعلیمی خدمات');

    await guestAgent.get('/lang/en');
  });

  test('10. Pagination and filtering remain fast with 10,000+ resources', async () => {
    const baseTime = Date.now();
    for (let i = 0; i < 10000; i += 1) {
      mock.db.resources.push({
        id: `res-bulk-${i}`,
        category: i % 2 === 0 ? 'solved-assignments' : 'past-papers',
        title: `Course ${1000 + (i % 500)} Study Material #${i}`,
        slug: `bulk-resource-${i}`,
        program_id: '22222222-2222-4222-8222-222222222222',
        course_code: String(1000 + (i % 500)),
        semester: 'Autumn 2025',
        level: 'Bachelor',
        description: 'Sample description',
        file_url: 'https://example.com/file.pdf',
        downloads: i % 100,
        views: i % 300,
        status: 'published',
        created_at: new Date(baseTime - i * 1000).toISOString(),
        updated_at: new Date(baseTime - i * 1000).toISOString(),
      });
    }

    const t0 = Date.now();
    const resPage = await guestAgent.get('/api/resources?category=solved-assignments&code=1042&page=1&limit=12&sort=downloads');
    const elapsed = Date.now() - t0;

    expect(resPage.status).toBe(200);
    expect(resPage.body.data.items.length).toBeLessThanOrEqual(12);
    expect(resPage.body.data.total).toBeGreaterThanOrEqual(10);
    expect(elapsed).toBeLessThan(1000);
  });

  test('11. Live HTTP server boots on ephemeral port and responds to real HTTP fetch', async () => {
    const server = app.listen(0);
    const { port } = server.address();
    try {
      const healthRes = await fetch(`http://127.0.0.1:${port}/api/health`);
      const healthJson = await healthRes.json();
      expect(healthRes.status).toBe(200);
      expect(healthJson.ok).toBe(true);

      const cssRes = await fetch(`http://127.0.0.1:${port}/css/style.css`);
      const cssText = await cssRes.text();
      expect(cssRes.status).toBe(200);
      expect(cssText).toContain('@media (min-width: 640px)');
      expect(cssText).toContain('@media (min-width: 960px)');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  test('12. Competitive Upgrades: Autocomplete, Course Hub, Program Hub, Tools, Bookmarks, Requests, Announcements & Flashcards', async () => {
    // 1. Live Autocomplete API
    const ac = await guestAgent.get('/api/autocomplete?q=8601');
    expect(ac.status).toBe(200);
    expect(ac.body.data.codes).toContain('8601');

    // 2. Unified Course Code Hub & Program Hub
    const courseHub = await guestAgent.get('/course/8601');
    expect(courseHub.status).toBe(200);
    expect(courseHub.text).toContain('Course Code 8601');
    expect(courseHub.text).toContain('application/ld+json');

    const progHub = await guestAgent.get('/program/bed');
    expect(progHub.status).toBe(200);
    expect(progHub.text).toContain('B.Ed');

    // 3. Student Super-Tools (Cover Page Generator & GPA Calculator)
    const cp = await guestAgent.get('/tools/cover-page');
    expect(cp.status).toBe(200);
    expect(cp.text).toContain('Assignment Cover Page Generator');

    const gpa = await guestAgent.get('/tools/gpa-calculator');
    expect(gpa.status).toBe(200);
    expect(gpa.text).toContain('Marks & CGPA Calculator');

    // 4. Flashcard single-question check (without leaking answers upfront)
    const quiz = mock.db.quizzes.find((q) => q.course_code === '8601');
    const qRow = mock.db.questions.find((q) => q.quiz_id === quiz.id);
    const stCsrf = await getCsrf(studentAgent);
    const fcCheck = await studentAgent
      .post(`/api/quizzes/${quiz.id}/check-question`)
      .set('X-CSRF-Token', stCsrf)
      .send({ question_id: qRow.id, selected: 'b' });
    expect(fcCheck.status).toBe(200);
    expect(fcCheck.body.data.is_correct).toBe(true);
    expect(fcCheck.body.data.explanation).toContain('2+2 equals 4');

    // 5. Bookmarks / My Study Folder
    const resItem = mock.db.resources.find((r) => r.slug === '8602-assessment-key-book-pdf');
    const bmToggle = await studentAgent
      .post('/api/bookmarks/toggle')
      .set('X-CSRF-Token', stCsrf)
      .send({ item_type: 'resource', item_id: resItem.id });
    expect(bmToggle.status).toBe(200);
    expect(bmToggle.body.data.bookmarked).toBe(true);

    const profilePage = await studentAgent.get('/profile');
    expect(profilePage.text).toContain('My Study Folder');
    expect(profilePage.text).toContain('8602 Assessment Key Book PDF');

    // 6. Missing Resource Request & Upvote + Admin management
    const guestCsrf = await getCsrf(guestAgent);
    const reqCreate = await guestAgent
      .post('/api/requests')
      .set('X-CSRF-Token', guestCsrf)
      .send({
        course_code: '8605',
        title: '8605 Educational Leadership Assignment 1',
        category: 'solved-assignments',
      });
    expect(reqCreate.status).toBe(201);
    const reqId = reqCreate.body.data.id;

    const reqUp = await guestAgent
      .post(`/api/requests/${reqId}/upvote`)
      .set('X-CSRF-Token', guestCsrf);
    expect(reqUp.status).toBe(200);
    expect(reqUp.body.data.upvotes).toBe(2);

    // 7. Admin Announcements & Requests + Missing Search Log
    await guestAgent.get('/search?q=nonexistent9999code');
    const admCsrf = await getCsrf(adminAgent);
    const annSave = await adminAgent
      .post('/admin/announcements/save')
      .set('X-CSRF-Token', admCsrf)
      .send({
        title: 'Autumn 2025 Workshops Active Now',
        badge_text: 'Urgent',
        variant: 'urgent',
        link_url: '/quizzes',
        is_active: 'on',
      });
    expect(annSave.status).toBe(302);

    const homeAfterAnn = await guestAgent.get('/');
    expect(homeAfterAnn.text).toContain('Autumn 2025 Workshops Active Now');

    const adminAnn = await adminAgent.get('/admin/announcements');
    expect(adminAnn.status).toBe(200);
    const adminReq = await adminAgent.get('/admin/requests');
    expect(adminReq.status).toBe(200);
    expect(adminReq.text).toContain('8605 Educational Leadership Assignment 1');
  });
});

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');
const { createLocalApp } = require('../scripts/local');
const { env } = require('../src/config/env');

test('Local preview keeps accounts across restarts and separates admin and student roles', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'study-preview-'));
  const host = new URL(env.APP_URL).host;
  const agent = app => request.agent(app).set('Host', host);
  const credentials = { full_name: 'Local User', email: 'local@example.org', password: 'ExampleTest328' };
  async function submit(browser, route, fields) {
    const csrf = await browser.get('/api/csrf-token').expect(200);
    return browser.post(route).type('form').send({ ...fields, _csrf: csrf.body.data.csrfToken }).expect(302);
  }
  try {
    const app = await createLocalApp(dir);
    const first = agent(app);
    await submit(first, '/register', credentials);
    await first.get('/admin').expect(200);
    await first.get('/admin/catalog').expect(200);
    const csrf = (await first.get('/api/csrf-token')).body.data.csrfToken;
    const catalog = (route, body) => first.post('/admin/catalog/' + route).set('X-CSRF-Token', csrf).send(body);
    await catalog('resource/save', { name: 'All' }).expect(400);
    const category = (await catalog('resource/save', { name: 'Study Notes' }).expect(200)).body.item;
    await catalog('resource/save', { name: 'study notes' }).expect(400);
    const program = (await catalog('program/save', { name: 'BS Maths' }).expect(200)).body.item;
    await catalog('blog/save', { name: 'Student Life' }).expect(200);
    await first.get('/admin/posts/new').expect(200, /Student Life/);
    await first.get('/admin/resources/new').expect(200, /Study Notes/);
    await first.get('/admin/quizzes/new').expect(200, /BS Maths/);
    await first.post('/admin/resources/save').set('X-CSRF-Token', csrf)
      .field('title','Math Revision').field('category',category.slug).field('program_id',program.id)
      .attach('resource_file', Buffer.from('%PDF-1.4'), 'math.pdf').expect(302);
    await first.get('/admin/media?picker=1').expect(200, /math.pdf/);
    await catalog('resource/save', { id: category.id, name: 'Revision Notes' }).expect(200);
    await first.get('/').expect(200, /Revision Notes/);
    await first.get('/resources/study-notes').expect(200, /Math Revision/);
    await first.get('/program/bs-maths').expect(200, /Math Revision/);
    await first.get('/sitemap.xml').expect(200, /resources\/study-notes/);
    await catalog('resource/delete', { id: category.id }).expect(400);
    await catalog('program/delete', { id: program.id }).expect(400);
    const unused = (await catalog('program/save', { name: 'Spare' }).expect(200)).body.item;
    await catalog('program/delete', { id: unused.id }).expect(200);
    const student = agent(app);
    await submit(student, '/register', { ...credentials, email: 'student@example.org' });
    await student.get('/admin').expect(403);
    await student.get('/admin/catalog').expect(403);
    expect(fs.readFileSync(path.join(dir, 'data.bin')).includes(credentials.password)).toBe(false);
    const resumed = agent(await createLocalApp(dir));
    const login = await submit(resumed, '/login', { ...credentials, next: '//example.org' });
    expect(login.headers.location).toBe('/admin');
    await resumed.get('/admin').expect(200);
    await resumed.get('/resources/study-notes').expect(200, /Math Revision/);
    const listing = await resumed.get('/resources/solved-assignments').expect(200);
    const slug = listing.text.match(/href="\/resource\/([^"]+)"/)[1];
    const download = await resumed.get('/download/' + slug + '?go=1').expect(302);
    await resumed.get(download.headers.location).expect(200).expect('Content-Disposition', /attachment/);
    await resumed.get(download.headers.location + '?preview=1').expect(200, /Sample study plan/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}, 30000);

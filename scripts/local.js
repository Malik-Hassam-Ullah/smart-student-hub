// Single-user development preview. Never connect to Supabase or deliver email.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const v8 = require('node:v8');
const express = require('express');
const { env } = require('../src/config/env');
if (env.NODE_ENV === 'production') throw new Error('Local preview is for development only.');
process.env.USE_MOCK_SUPABASE = '1';
const port = Number(process.env.LOCAL_PORT || 3100);
const host = '127.0.0.1';
Object.assign(env, {
  APP_URL: 'http://' + host + ':' + port, COOKIE_SECURE: false,
  SMTP_HOST: '', ADMIN_NOTIFY_EMAIL: '', SUPABASE_URL: '',
  SUPABASE_ANON_KEY: '', SUPABASE_SERVICE_ROLE_KEY: '',
});
const { createMockSupabase } = require('../tests/helpers/mockSupabase');
const { setSupabaseClients } = require('../src/config/supabase');
const { runSeed } = require('./seed');
const { createApp } = require('../src/app');
const token = () => crypto.randomBytes(32).toString('hex');
const hash = (password, salt = token()) => salt + ':' + crypto.scryptSync(password, salt, 64).toString('hex');

function localAuth(db) {
  const sessions = new Map();
  const invalid = { data: {}, error: { message: 'Invalid email or password' } };
  function sessionFor(account) {
    if (!account) return invalid;
    const { id, email, user_metadata } = account;
    const user = { id, email, user_metadata };
    const access_token = token();
    const refresh_token = token();
    sessions.set(access_token, { id, until: Date.now() + 3600000 });
    sessions.set(refresh_token, { id, until: Date.now() + 86400000, refresh: true });
    return { data: { user, session: { user, access_token, refresh_token, expires_in: 3600 } }, error: null };
  }
  function lookup(key, refresh = false) {
    const session = sessions.get(key);
    if (!session || !!session.refresh !== refresh || session.until <= Date.now()) return null;
    return db.authUsers.find(u => u.id === session.id);
  }
  function register({ email, password, options, user_metadata }) {
    if (db.authUsers.some(u => u.email === email)) return { data: {}, error: { message: 'Email already registered' } };
    const user = { id: crypto.randomUUID(), email, digest: hash(password), user_metadata: user_metadata || options?.data || {} };
    db.authUsers.push(user);
    db.profiles.push({ id: user.id, email, full_name: user.user_metadata.full_name || email,
      role: db.profiles.length ? 'student' : 'admin', is_active: true, created_at: new Date().toISOString() });
    return sessionFor(user);
  }
  return {
    signUp: register,
    signInWithPassword({ email, password }) {
      const user = db.authUsers.find(u => u.email === email);
      return user && hash(password, user.digest.split(':')[0]) === user.digest ? sessionFor(user) : invalid;
    },
    getUser(key) {
      const user = lookup(key);
      return user ? { data: { user: { id: user.id, email: user.email } }, error: null } : invalid;
    },
    refreshSession({ refresh_token }) {
      const user = lookup(refresh_token, true);
      sessions.delete(refresh_token);
      return sessionFor(user);
    },
    admin: {
      createUser: register,
      updateUserById(id, attrs) {
        const user = db.authUsers.find(u => u.id === id);
        if (!user) return invalid;
        if (attrs.password) user.digest = hash(attrs.password);
        return { data: { user: { id, email: user.email } }, error: null };
      },
      deleteUser(id) {
        db.authUsers = db.authUsers.filter(u => u.id !== id);
        db.profiles = db.profiles.filter(u => u.id !== id);
        return { data: {}, error: null };
      },
    },
  };
}

async function createLocalApp(dir = path.resolve(__dirname, '../.study-local')) {
  const file = path.join(dir, 'data.bin');
  require('../src/utils/cache').clear();
  const clients = createMockSupabase();
  const { db, admin } = clients;
  for (const collection of Object.values(db)) {
    if (Array.isArray(collection)) collection.length = 0;
    else collection.clear();
  }
  admin.auth = localAuth(db);
  setSupabaseClients(clients);
  fs.mkdirSync(dir, { recursive: true });
  let previous;
  function save() {
    const bytes = v8.serialize(db);
    if (previous?.equals(bytes)) return;
    fs.writeFileSync(file + '.tmp', bytes, { mode: 0o600 });
    fs.renameSync(file + '.tmp', file);
    previous = bytes;
  }
  if (fs.existsSync(file)) {
    Object.assign(db, v8.deserialize(fs.readFileSync(file)));
    for (const item of db.resources) {
      if (item.file_url === env.APP_URL + '/sample/' + item.id) item.file_url = '/sample/' + item.id;
    }
  } else {
    await runSeed(admin);
    const general = db.settings.find(s => s.key === 'general').value;
    Object.assign(general, { whatsapp: '', phone: '', social_youtube: '', social_facebook: '', social_whatsapp: '' });
    for (const r of db.resources) {
      r.video_url = '';
      r.file_url = '/sample/' + r.id;
      r.format = 'TXT';
      r.description = '<p>Sample listing for testing. Download a study planning worksheet for this topic.</p>';
    }
    save();
  }
  const storage = admin.storage.from;
  admin.storage.from = bucket => ({
    ...storage(bucket),
    getPublicUrl: key => ({ data: { publicUrl: env.APP_URL + '/local-files/' + bucket + '/' + key } }),
  });
  const app = express();
  app.use((req, res, next) => {
    if (req.headers.host !== host + ':' + port) return res.sendStatus(403);
    res.locals.localPreview = true;
    next();
  });
  app.get('/local-files/*', (req, res) => {
    const data = db.storage.get(req.params[0]);
    if (!data) return res.sendStatus(404);
    res.set('X-Content-Type-Options', 'nosniff').type(path.extname(req.params[0])).send(Buffer.from(data));
  });
  app.get('/sample/:id', (req, res) => {
    const item = db.resources.find(r => r.id === req.params.id && r.status === 'published');
    if (!item) return res.sendStatus(404);
    if (req.query.preview !== '1') res.attachment('study-plan.txt');
    res.type('text/plain').send(['Study Hub | Sample study plan', item.title,
      '', 'Target date:', 'Topics to review:', 'Key concepts:', 'Practice questions:', 'Notes for my tutor:'].join('\r\n'));
  });
  app.use((req, res, next) => {
    if (!/^\/(css|js|img)\//.test(req.path)) res.on('finish', save);
    next();
  });
  app.use(createApp());
  return app;
}
module.exports = { createLocalApp };
if (require.main === module) createLocalApp().then(app => {
  app.listen(port, host, () => console.log('Local preview ' + env.APP_URL + ' — first registered account is local admin.'));
}).catch(error => { console.error(error); process.exitCode = 1; });

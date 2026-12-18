const crypto = require('crypto');

function uuid() {
  return crypto.randomUUID();
}

function createInitialDb() {
  const adminId = '11111111-1111-4111-8111-111111111111';
  const progBedId = '22222222-2222-4222-8222-222222222222';
  const catBlogId = '33333333-3333-4333-8333-333333333333';
  const headerMenuId = '44444444-4444-4444-8444-444444444444';
  const footerMenuId = '55555555-5555-4555-8555-555555555555';

  return {
    authUsers: [
      { id: adminId, email: 'admin@studyhub.pk', password: 'AdminPassword123', user_metadata: { full_name: 'Site Admin' } },
    ],
    profiles: [
      { id: adminId, email: 'admin@studyhub.pk', full_name: 'Site Admin', avatar_url: '', role: 'admin', is_active: true, created_at: new Date().toISOString() },
    ],
    categories: [
      { id: catBlogId, type: 'blog', name: 'Study Guides', slug: 'study-guides', description: 'Guides', icon: 'book', sort_order: 1 },
    ],
    programs: [
      { id: progBedId, name: 'B.Ed (1.5 / 2.5 / 4 Years)', slug: 'bed', level: 'Bachelor', sort_order: 1 },
    ],
    resources: [
      {
        id: '66666666-6666-4666-8666-666666666666',
        category: 'solved-assignments',
        title: '8601 Seeded Assignment',
        slug: '8601-seeded-assignment',
        program_id: progBedId,
        course_code: '8601',
        semester: 'Autumn 2025',
        level: 'Bachelor',
        description: '<p>Seeded resource description</p>',
        file_url: 'https://example.com/8601.pdf',
        file_path: '',
        thumbnail_url: '',
        video_url: '',
        downloads: 10,
        views: 25,
        status: 'published',
        author_id: adminId,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ],
    quizzes: [],
    questions: [],
    attempts: [],
    posts: [],
    pages: [
      { id: uuid(), title: 'About Study Hub', slug: 'about', content: '<p>About Study Hub page.</p>', meta_title: '', meta_description: '', status: 'published', updated_at: new Date().toISOString() },
    ],
    comments: [],
    contact_messages: [],
    menus: [
      { id: headerMenuId, name: 'Main Header Menu', location: 'header' },
      { id: footerMenuId, name: 'Footer Quick Links', location: 'footer' },
    ],
    menu_items: [
      { id: uuid(), menu_id: headerMenuId, label: 'Home', url: '/', target: '_self', sort_order: 0 },
      { id: uuid(), menu_id: headerMenuId, label: 'Quizzes', url: '/quizzes', target: '_self', sort_order: 1 },
      { id: uuid(), menu_id: footerMenuId, label: 'About Us', url: '/about', target: '_self', sort_order: 0 },
    ],
    settings: [],
    media: [],
    activity_log: [],
    daily_metrics: [],
    bookmarks: [],
    resource_requests: [],
    request_upvotes: [],
    announcements: [],
    search_logs: [],
    storage: new Map(),
    tokens: new Map([[`tok_${adminId}`, adminId]]),
  };
}

class QueryBuilder {
  constructor(db, table) {
    this.db = db;
    this.table = table;
    this.op = 'select';
    this.columns = '*';
    this.selectOpts = {};
    this.filters = [];
    this.orders = [];
    this.rangeBounds = null;
    this.limitCount = null;
    this.payload = null;
    this.expectSingle = false;
    this.expectMaybeSingle = false;
  }

  select(cols = '*', opts = {}) {
    if (this.op === 'select') {
      this.columns = cols;
      this.selectOpts = opts;
    } else {
      this.returnSelected = true;
      this.columns = cols;
    }
    return this;
  }

  insert(rows) {
    this.op = 'insert';
    this.payload = Array.isArray(rows) ? rows : [rows];
    return this;
  }

  update(patch) {
    this.op = 'update';
    this.payload = patch;
    return this;
  }

  upsert(rows, opts = {}) {
    this.op = 'upsert';
    this.payload = Array.isArray(rows) ? rows : [rows];
    this.upsertOpts = opts;
    return this;
  }

  delete() {
    this.op = 'delete';
    return this;
  }

  eq(col, val) { this.filters.push((r) => r[col] === val); return this; }
  neq(col, val) { this.filters.push((r) => r[col] !== val); return this; }
  in(col, vals) { this.filters.push((r) => vals.includes(r[col])); return this; }
  contains(col, vals) {
    this.filters.push((r) => Array.isArray(r[col]) && vals.every((v) => r[col].includes(v)));
    return this;
  }
  not(col, op, val) {
    if (op === 'is' && val === null) {
      this.filters.push((r) => r[col] !== null && r[col] !== undefined);
    } else if (op === 'ilike') {
      const needle = String(val).replace(/%/g, '').toLowerCase();
      this.filters.push((r) => !String(r[col] || '').toLowerCase().includes(needle));
    }
    return this;
  }
  ilike(col, pattern) {
    const needle = String(pattern).replace(/%/g, '').toLowerCase();
    this.filters.push((r) => String(r[col] || '').toLowerCase().includes(needle));
    return this;
  }
  or(expr) {
    const parts = expr.split(',').map((p) => p.trim());
    this.filters.push((r) => parts.some((p) => {
      const [col, op, ...rest] = p.split('.');
      const val = rest.join('.');
      if (op === 'ilike') {
        const needle = val.replace(/%/g, '').toLowerCase();
        return String(r[col] || '').toLowerCase().includes(needle);
      }
      return String(r[col] || '') === val;
    }));
    return this;
  }
  order(col, { ascending = true } = {}) {
    this.orders.push({ col, ascending });
    return this;
  }
  range(from, to) {
    this.rangeBounds = [from, to];
    return this;
  }
  limit(n) {
    this.limitCount = n;
    return this;
  }
  single() {
    this.expectSingle = true;
    return this.execute();
  }
  maybeSingle() {
    this.expectMaybeSingle = true;
    return this.execute();
  }

  then(resolve, reject) {
    return this.execute().then(resolve, reject);
  }

  hydrateRow(row) {
    const copy = { ...row };
    if (this.table === 'resources' || this.table === 'quizzes' || this.table === 'resource_requests') {
      copy.program = this.db.programs.find((p) => p.id === row.program_id) || null;
    }
    if (this.table === 'posts') {
      copy.category = this.db.categories.find((c) => c.id === row.category_id) || null;
      copy.author = this.db.profiles.find((p) => p.id === row.author_id) || null;
    }
    if (this.table === 'attempts') {
      copy.profile = this.db.profiles.find((p) => p.id === row.user_id) || null;
      copy.quiz = this.db.quizzes.find((q) => q.id === row.quiz_id) || null;
    }
    if (this.table === 'comments') {
      copy.author = this.db.profiles.find((p) => p.id === row.user_id) || null;
    }
    if (this.table === 'activity_log') {
      copy.actor = this.db.profiles.find((p) => p.id === row.user_id) || null;
    }
    // Project only explicitly requested simple columns if specified (crucial for questions security!)
    if (this.columns && this.columns !== '*' && !this.columns.includes('(')) {
      const cols = this.columns.split(',').map((c) => c.trim());
      const projected = {};
      for (const c of cols) {
        if (c in copy) projected[c] = copy[c];
      }
      return projected;
    }
    return copy;
  }

  async execute() {
    const tableArr = this.db[this.table];
    if (!tableArr) {
      return { data: null, error: { message: `Unknown table ${this.table}` } };
    }

    if (this.op === 'insert') {
      const inserted = this.payload.map((item) => {
        const row = {
          id: item.id || uuid(),
          created_at: item.created_at || new Date().toISOString(),
          updated_at: item.updated_at || new Date().toISOString(),
          downloads: item.downloads ?? 0,
          views: item.views ?? 0,
          ...item,
        };
        tableArr.push(row);
        return this.hydrateRow(row);
      });
      if (this.expectSingle) return { data: inserted[0], error: null };
      if (this.expectMaybeSingle) return { data: inserted[0] || null, error: null };
      return { data: inserted, error: null };
    }

    if (this.op === 'upsert') {
      const conflictKey = this.upsertOpts?.onConflict || 'id';
      const out = [];
      for (const item of this.payload) {
        const idx = tableArr.findIndex((r) => conflictKey.split(',').every(key => r[key] === item[key]));
        if (idx >= 0) {
          tableArr[idx] = { ...tableArr[idx], ...item, updated_at: new Date().toISOString() };
          out.push(this.hydrateRow(tableArr[idx]));
        } else {
          const row = { id: item.id || uuid(), created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...item };
          tableArr.push(row);
          out.push(this.hydrateRow(row));
        }
      }
      if (this.expectSingle) return { data: out[0], error: null };
      return { data: out, error: null };
    }

    const matched = tableArr.filter((r) => this.filters.every((fn) => fn(r)));

    if (this.op === 'update') {
      const updated = matched.map((r) => {
        Object.assign(r, this.payload, { updated_at: new Date().toISOString() });
        return this.hydrateRow(r);
      });
      if (this.expectSingle) return { data: updated[0] || null, error: null };
      if (this.expectMaybeSingle) return { data: updated[0] || null, error: null };
      return { data: updated, error: null };
    }

    if (this.op === 'delete') {
      const idsToDelete = new Set(matched.map((r) => r));
      this.db[this.table] = tableArr.filter((r) => !idsToDelete.has(r));
      return { data: matched, error: null };
    }

    // SELECT
    let rows = [...matched];
    for (const { col, ascending } of [...this.orders].reverse()) {
      rows.sort((a, b) => {
        if (a[col] === b[col]) return 0;
        if (a[col] === undefined || a[col] === null) return 1;
        if (b[col] === undefined || b[col] === null) return -1;
        return (a[col] < b[col] ? -1 : 1) * (ascending ? 1 : -1);
      });
    }

    const count = rows.length;
    if (this.rangeBounds) {
      rows = rows.slice(this.rangeBounds[0], this.rangeBounds[1] + 1);
    } else if (this.limitCount !== null) {
      rows = rows.slice(0, this.limitCount);
    }

    if (this.selectOpts?.head) {
      return { data: null, count, error: null };
    }

    const hydrated = rows.map((r) => this.hydrateRow(r));
    if (this.expectSingle) {
      if (!hydrated[0]) return { data: null, error: { message: 'Not found' } };
      return { data: hydrated[0], error: null };
    }
    if (this.expectMaybeSingle) {
      return { data: hydrated[0] || null, error: null };
    }
    return { data: hydrated, count, error: null };
  }
}

function createMockSupabase() {
  const db = createInitialDb();

  const client = {
    db,
    from(table) {
      return new QueryBuilder(db, table);
    },
    async rpc(fnName, params) {
      if (fnName === 'increment_resource_views') {
        const r = db.resources.find((x) => x.id === params.p_id);
        if (r) r.views = Number(r.views || 0) + 1;
        return { data: null, error: null };
      }
      if (fnName === 'increment_resource_downloads') {
        const r = db.resources.find((x) => x.id === params.p_id);
        if (r) r.downloads = Number(r.downloads || 0) + 1;
        return { data: r ? r.downloads : 0, error: null };
      }
      if (fnName === 'increment_request_upvote') {
        const exists = db.request_upvotes.some((u) => u.request_id === params.p_request_id && u.voter_key === params.p_voter_key);
        const reqRow = db.resource_requests.find((r) => r.id === params.p_request_id);
        if (!exists && reqRow) {
          db.request_upvotes.push({ id: uuid(), request_id: params.p_request_id, voter_key: params.p_voter_key });
          reqRow.upvotes = Number(reqRow.upvotes || 0) + 1;
        }
        return { data: reqRow ? reqRow.upvotes : 0, error: null };
      }
      return { data: null, error: null };
    },
    storage: {
      from(bucket) {
        return {
          async upload(path, buffer) {
            db.storage.set(`${bucket}/${path}`, buffer);
            return { data: { path }, error: null };
          },
          getPublicUrl(path) {
            return { data: { publicUrl: `https://mock-supabase.local/storage/v1/object/public/${bucket}/${path}` } };
          },
          async download(path) {
            const buf = db.storage.get(`${bucket}/${path}`);
            if (!buf) return { data: null, error: { message: 'Missing' } };
            return { data: new Blob([buf]), error: null };
          },
          async remove(paths) {
            for (const p of paths) db.storage.delete(`${bucket}/${p}`);
            return { data: null, error: null };
          },
        };
      },
    },
    auth: {
      async signUp({ email, password, options }) {
        if (db.authUsers.some((u) => u.email === email)) {
          return { data: { user: null, session: null }, error: { message: 'User already registered' } };
        }
        const id = uuid();
        const user = { id, email, password, user_metadata: options?.data || {} };
        db.authUsers.push(user);
        db.profiles.push({
          id,
          email,
          full_name: options?.data?.full_name || email.split('@')[0],
          avatar_url: '',
          role: 'student',
          is_active: true,
          created_at: new Date().toISOString(),
        });
        const tok = `tok_${id}`;
        db.tokens.set(tok, id);
        return {
          data: {
            user,
            session: { access_token: tok, refresh_token: `ref_${id}`, expires_in: 3600, user },
          },
          error: null,
        };
      },
      async signInWithPassword({ email, password }) {
        const user = db.authUsers.find((u) => u.email === email && u.password === password);
        if (!user) return { data: { user: null, session: null }, error: { message: 'Invalid login credentials' } };
        const tok = `tok_${user.id}`;
        db.tokens.set(tok, user.id);
        return {
          data: {
            user,
            session: { access_token: tok, refresh_token: `ref_${user.id}`, expires_in: 3600, user },
          },
          error: null,
        };
      },
      async getUser(token) {
        const uid = db.tokens.get(token);
        const user = db.authUsers.find((u) => u.id === uid);
        if (!user) return { data: { user: null }, error: { message: 'Invalid token' } };
        return { data: { user }, error: null };
      },
      async refreshSession({ refresh_token }) {
        const uid = String(refresh_token || '').replace('ref_', '');
        const user = db.authUsers.find((u) => u.id === uid);
        if (!user) return { data: { session: null }, error: { message: 'Invalid refresh token' } };
        const tok = `tok_${user.id}`;
        db.tokens.set(tok, user.id);
        return { data: { session: { access_token: tok, refresh_token, expires_in: 3600, user } }, error: null };
      },
      async resetPasswordForEmail() {
        return { data: {}, error: null };
      },
      admin: {
        async createUser({ email, password, user_metadata }) {
          const id = uuid();
          const user = { id, email, password, user_metadata: user_metadata || {} };
          db.authUsers.push(user);
          db.profiles.push({
            id,
            email,
            full_name: user_metadata?.full_name || email.split('@')[0],
            avatar_url: '',
            role: 'student',
            is_active: true,
            created_at: new Date().toISOString(),
          });
          return { data: { user }, error: null };
        },
        async updateUserById(id, attrs) {
          const user = db.authUsers.find((u) => u.id === id);
          if (user && attrs.password) user.password = attrs.password;
          return { data: { user }, error: null };
        },
        async deleteUser(id) {
          db.authUsers = db.authUsers.filter((u) => u.id !== id);
          return { data: {}, error: null };
        },
        async listUsers() {
          return { data: { users: db.authUsers }, error: null };
        },
      },
    },
  };

  return { anon: client, admin: client, db };
}

module.exports = { createMockSupabase };

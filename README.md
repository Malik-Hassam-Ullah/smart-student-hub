# Study Hub — Free Educational Resource Platform (Pakistan)

A complete, production-ready educational platform built with **Node.js, Express, EJS, and Supabase** featuring 9 academic resource categories, server-graded workshop quizzes with leaderboards, blog, comments, Urdu RTL support, dark mode, SEO (`sitemap.xml`, `robots.txt`, JSON-LD), and a **WordPress-style Admin Dashboard (`/admin`)**.

---

## Local preview

With Node.js 20 or newer, run `npm ci` once and then `npm run local`. Open [Study Hub](http://127.0.0.1:3100). Register the first account to manage the local dashboard at `/admin`. Additional accounts start as students. Use development credentials only.

The preview binds to the loopback address. It stores local accounts, uploads, and changes in the ignored `.study-local/data.bin` file. Run only one preview process at a time. Restarting signs users out and keeps saved content. The catalog uses example listings with downloadable planning worksheets. Email delivery and password recovery are disabled. Preview data stays separate from Supabase.

Use `npm start` for the Supabase-backed server. It requires a reachable project and credentials. Replace example downloads, contact details, and other seed content before publishing.

## Part 1: Step-by-Step Setup Guide (Simple English)

Follow these numbered steps—no programming experience required:

### Step 1: Create a Free Supabase Project
1. Go to [https://supabase.com](https://supabase.com) and click **Start your project** (sign in with GitHub or Email).
2. Click **New Project**, choose an organization, enter project name `study-hub`, set a strong database password, and select the closest region (e.g. Singapore or Frankfurt). Click **Create new project** and wait ~2 minutes.

### Step 2: Create the Database Tables & Storage Bucket
1. In your Supabase Dashboard, click **SQL Editor** in the left sidebar.
2. Click **+ New query**.
3. Open the file `supabase/schema.sql` from this project, copy **all** its contents, paste it into the SQL Editor, and click **Run**.
4. You should see **Success. No rows returned**. This automatically creates all tables, indexes, security rules (RLS), triggers, and the `uploads` storage bucket.

### Step 3: Copy Your Supabase Keys into `.env`
1. In Supabase Dashboard, go to **Project Settings** (gear icon) → **API**.
2. Copy the three values:
   - **Project URL** → `SUPABASE_URL`
   - **anon public** key → `SUPABASE_ANON_KEY`
   - **service_role secret** key → `SUPABASE_SERVICE_ROLE_KEY` *(Keep this private!)*
3. In your project folder, copy `.env.example` to a new file named `.env`.
4. Paste those three keys into `.env`, and replace `SESSION_SECRET` and `CSRF_SECRET` with random long strings (at least 32 characters).

### Step 4: Install, Seed Data, Create Admin & Run
Open a terminal in your project folder and run these commands one by one:

```bash
npm install
npm run seed
npm start
```

1. Open your browser at `http://localhost:3000`.
2. Click **Register** and create your account with your own email address.
3. Promote yourself to **Admin** by running:
   ```bash
   npm run make-admin -- your-email@example.com
   ```
4. Log out and log back in, then visit `http://localhost:3000/admin` to open the WordPress-style Admin Dashboard!

---

## Part 2: Setup Guide in Roman Urdu (آسان اردو رہنمائی)

Agar aap non-programmer hain to bilkul pareshan na hon, neeche diye gaye steps follow karein:

1. **Free Supabase Account Banayein**: `https://supabase.com` par ja kar free account banayein aur **New Project** par click karein. Project ka naam `study-hub` rakhein aur create kar dein.
2. **Database Tables Banayein**: Supabase ke left menu mein **SQL Editor** kholein → **New query** par click karein → is project ki file `supabase/schema.sql` ka poora code copy kar ke paste karein aur **Run** button dabayein. Sab tables aur `uploads` folder khud ban jayenge.
3. **API Keys `.env` mein Dalein**: Supabase mein **Project Settings → API** par jayein. Wahan se `Project URL`, `anon public` key aur `service_role` key copy karein. Folder mein `.env.example` ko copy kar ke `.env` naam ki file banayein aur teeno keys wahan paste kar dein.
4. **Website Chalayein**: Terminal (ya PowerShell / CMD) khol kar yeh commands likhein:
   - `npm install` (tamam packages install karne ke liye)
   - `npm run seed` (10 sample assignments/books, 2 quizzes aur 3 blog posts dalne ke liye)
   - `npm start` (website start karne ke liye)
5. **Admin Banayein**: Browser mein `http://localhost:3000/register` par apna account banayein. Phir terminal mein yeh command chalayein:
   - `npm run make-admin -- apni-email@gmail.com`
   Ab `http://localhost:3000/admin` kholein — aapka poora WordPress jaisa Admin Dashboard tayar hai!

---

## Part 3: Free Deployment Guides

### Option A: Deploy Free on Render (Recommended)
1. Push your code to GitHub (never commit `.env`).
2. Go to [https://render.com](https://render.com) → **New +** → **Blueprint** (or **Web Service**) and connect your GitHub repo (`render.yaml` is already included!).
3. Add Environment Variables in Render Dashboard:
   - `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
   - `APP_URL` = `https://your-app-name.onrender.com`
   - `COOKIE_SECURE` = `true`
4. In Supabase Dashboard → **Authentication → URL Configuration**, set **Site URL** to `https://your-app-name.onrender.com` and add `https://your-app-name.onrender.com/**` to Redirect URLs.

### Option B: Deploy on Railway
1. Go to [https://railway.app](https://railway.app) → **New Project → Deploy from GitHub Repo**.
2. Set Start Command: `npm start` and add the same environment variables (`NODE_ENV=production`, `COOKIE_SECURE=true`, `APP_URL`, `SESSION_SECRET`, `CSRF_SECRET`, `SUPABASE_*`).

### Option C: Deploy on a Linux VPS with PM2
```bash
git clone https://github.com/Malik-Hassam-Ullah/smart-student-hub.git
cd smart-student-hub
cp .env.example .env   # fill in production values + COOKIE_SECURE=true
npm install --omit=dev
npm install -g pm2
pm2 start src/server.js --name study-hub
pm2 save
pm2 startup
```
Put Nginx or Caddy in front of port `3000` with HTTPS enabled.

---

## Troubleshooting

- **"Supabase is not configured"**: Make sure your file is named `.env` (not `.env.txt` or `.env.example`) and has no spaces around `=`.
- **Login redirects back to `/login`**: If running on `http://localhost:3000`, make sure `COOKIE_SECURE=false` in `.env`. Only set `COOKIE_SECURE=true` on HTTPS sites.
- **Email verification not arriving**: On Supabase free tier, check your Spam folder or go to Supabase **Authentication → Providers → Email** and temporarily toggle off "Confirm email" for local testing.
- **File upload error**: Confirm `supabase/schema.sql` ran completely so the `uploads` storage bucket exists.

---

## Running Automated Tests

```bash
npm test
```
Runs the full Jest + Supertest suite covering public pages, 9 resource categories, search, server-side quiz grading (verifying answers are never leaked), auth & RBAC boundaries, CSRF protection, comment moderation, admin dashboard actions, and SEO endpoints.

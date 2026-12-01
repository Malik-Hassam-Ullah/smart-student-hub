const { isSupabaseConfigured } = require('../src/config/env');
const { getSupabaseAdmin } = require('../src/config/supabase');

async function makeAdmin() {
  const emailArg = process.argv.slice(2).find((a) => a.includes('@'));
  if (!emailArg) {
    console.error('Usage: npm run make-admin -- user@example.com');
    process.exit(1);
  }
  if (!isSupabaseConfigured()) {
    console.error('❌ Supabase is not configured in .env.');
    process.exit(1);
  }

  const email = emailArg.trim().toLowerCase();
  const admin = getSupabaseAdmin();

  const { data: profile, error } = await admin
    .from('profiles')
    .select('id, email, full_name, role')
    .ilike('email', email)
    .maybeSingle();

  if (error) throw error;

  if (!profile) {
    // Try finding in auth.users directly in case trigger hadn't run
    const { data: usersData, error: listErr } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
    if (listErr) throw listErr;
    const authUser = (usersData?.users || []).find((u) => (u.email || '').toLowerCase() === email);
    if (!authUser) {
      console.error(`❌ No user found with email "${email}". Please register that account on the website first.`);
      process.exit(1);
    }
    const { error: upsertErr } = await admin.from('profiles').upsert({
      id: authUser.id,
      email: authUser.email,
      full_name: authUser.user_metadata?.full_name || authUser.email.split('@')[0],
      role: 'admin',
      is_active: true,
    });
    if (upsertErr) throw upsertErr;
    console.log(`✅ Created profile & promoted ${email} to ADMIN.`);
    process.exit(0);
  }

  const { error: updateErr } = await admin
    .from('profiles')
    .update({ role: 'admin', is_active: true })
    .eq('id', profile.id);
  if (updateErr) throw updateErr;

  console.log(`✅ User ${profile.email} (${profile.full_name}) is now an ADMIN! Log in at /login and visit /admin.`);
  process.exit(0);
}

makeAdmin().catch((err) => {
  console.error('❌ Failed to promote user:', err.message);
  process.exit(1);
});

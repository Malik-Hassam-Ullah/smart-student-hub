const { createClient } = require('@supabase/supabase-js');
const { env, isSupabaseConfigured } = require('./env');

let anonClient = null;
let adminClient = null;

function createClients() {
  if (!isSupabaseConfigured()) {
    return { anon: null, admin: null };
  }
  const options = {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  };
  return {
    anon: createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, options),
    admin: createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, options),
  };
}

function getSupabaseAnon() {
  if (!anonClient) {
    const clients = createClients();
    anonClient = clients.anon;
    adminClient = clients.admin;
  }
  if (!anonClient) {
    const err = new Error('Supabase is not configured. Please fill in SUPABASE_URL, SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY in your .env file.');
    err.status = 503;
    throw err;
  }
  return anonClient;
}

function getSupabaseAdmin() {
  if (!adminClient) {
    const clients = createClients();
    anonClient = clients.anon;
    adminClient = clients.admin;
  }
  if (!adminClient) {
    const err = new Error('Supabase is not configured. Please fill in SUPABASE_URL, SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY in your .env file.');
    err.status = 503;
    throw err;
  }
  return adminClient;
}

/**
 * Allows injecting mock/in-memory Supabase clients during automated tests.
 */
function setSupabaseClients({ anon, admin }) {
  anonClient = anon;
  adminClient = admin;
}

module.exports = {
  getSupabaseAnon,
  getSupabaseAdmin,
  setSupabaseClients,
};

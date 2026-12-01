const { env, isSupabaseConfigured } = require('./config/env');
const { createApp } = require('./app');

const app = createApp();

const server = app.listen(env.PORT, () => {
  console.log(`\n🚀 Study Hub running at ${env.APP_URL} (port ${env.PORT}, env: ${env.NODE_ENV})`);
  if (!isSupabaseConfigured()) {
    console.warn('⚠️  Supabase keys are not configured yet. Copy .env.example to .env and add your Supabase credentials.');
  }
});

process.on('SIGTERM', () => {
  server.close(() => process.exit(0));
});

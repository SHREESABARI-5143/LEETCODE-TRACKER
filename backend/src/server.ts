const dotenv = require('dotenv');
dotenv.config();

if (process.env.NODE_ENV === 'production') {
  const {DATABASE_URL, JWT_SECRET, JWT_REFRESH_SECRET} = process.env;
  if (!DATABASE_URL || !JWT_SECRET || !JWT_REFRESH_SECRET ||
      JWT_SECRET.length < 32 || JWT_REFRESH_SECRET.length < 32 || JWT_SECRET === JWT_REFRESH_SECRET)
    throw new Error('Set DATABASE_URL and two distinct random JWT secrets of at least 32 characters');
}
const app = require('./app');
const pool = require('./config/db');

const PORT = process.env.PORT || 5000;

async function startServer() {
  try {
    const tenant = require('./platform/context');
    // A sleeping database can take several seconds to accept the first connection.
    for (let attempt = 1; ; attempt++) {
      try {
        await pool.runMigrations();
        const [campuses] = await pool.query('SELECT id FROM public.ct_colleges WHERE id>1 AND start_at IS NOT NULL');
        for (const campus of campuses) await tenant.run(campus.id, () => pool.runMigrations());
        break;
      } catch (err) {
        if (attempt >= 3 || !/^(08|57P0|53300|40P01|ECONN|ETIMEDOUT|EAI_AGAIN)|timeout/i.test(String(err.code || err.message))) throw err;
        console.warn('[Startup] Database unavailable, retrying', attempt);
        await new Promise(resolve => setTimeout(resolve, 3000 * attempt));
      }
    }
    const notify=()=>require('./platform/billing').lifecycle().catch(()=>console.warn('Notification job failed'));
    require('node-cron').schedule('* * * * *',notify); void notify();
    console.log('[Server] PostgreSQL database schema verified & ready.');

    const { INITIAL_ADMIN_EMAIL, INITIAL_ADMIN_PASSWORD } = process.env;
    if (INITIAL_ADMIN_EMAIL && INITIAL_ADMIN_PASSWORD) {
      const [existing] = await pool.query('SELECT id FROM users LIMIT 1');
      if (!existing.length) {
        if (INITIAL_ADMIN_PASSWORD.length < 16) throw new Error('Use a longer admin password');
        const hash = await require('bcrypt').hash(INITIAL_ADMIN_PASSWORD, 12);
        await pool.query("INSERT INTO users(name,email,password_hash,role) VALUES ('Administrator',?,?,'ADMIN')",
          [INITIAL_ADMIN_EMAIL.trim().toLowerCase(), hash]);
      }
    }

    // Run recovery in each enabled college, even if the scheduled wake-up was late.
    const { recoverDaily } = require('./jobs/cronSync');
    await tenant.each(recoverDaily);

    const server = app.listen(PORT, '0.0.0.0', () => {
      console.log(`[Server] CodeTrack analytics backend running on Port ${PORT}`);

      require('./services/contestHistory').recover().catch(err =>
        console.warn('[Contest history]', err.message));

      // Initialize background cron jobs
      try {
        const { initCronScheduler } = require('./jobs/cronSync');
        initCronScheduler();
        console.log('[Cron] Periodic sync cron scheduler initialized.');
      } catch (err) {
        console.warn('[Cron Warning] Failed to initialize sync cron scheduler:', err.message);
      }

      try {
        const { initContestCron } = require('./jobs/contestCron');
        initContestCron();
        console.log('[Cron] Automated contest discovery cron initialized.');
      } catch (err) {
        console.warn('[Cron Warning] Failed to initialize contest cron:', err.message);
      }
    });

    process.once('SIGTERM', () => {
      console.log('[Server] SIGTERM received. Shutting down server gracefully.');
      for (const task of require('node-cron').getTasks().values()) task.stop();
      setTimeout(() => process.exit(1), 25000).unref();
      server.close(async () => {
        await pool.end();
        console.log('[Server] HTTP and database connections closed.');
        process.exit(0);
      });
    });

  } catch (err) {
    console.error('[Fatal Startup Error]: Failed to start server:', err);
    process.exit(1);
  }
}

startServer();

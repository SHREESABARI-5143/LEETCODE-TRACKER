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
    // Execute idempotent PostgreSQL migrations on startup
    await pool.runMigrations();
    const tenant=require('./platform/context');
    const [campuses]=await pool.query('SELECT id FROM public.ct_colleges WHERE id>1 AND start_at IS NOT NULL');
    for(const campus of campuses) await tenant.run(campus.id,()=>pool.runMigrations());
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

    // Ensure daily cycle baselines and rolling stats are up to date with active 5:30 AM IST cycle
    try {
      const baselineService = require('./services/baselineService');
      const leetcodeService = require('./services/leetcodeService');
      const currentCycle = leetcodeService.getCurrent530AmCycleKey();
      const [staleRows] = await pool.query(
        `SELECT COUNT(*) AS count FROM leetcode_stats WHERE baseline_cycle < ?`,
        [currentCycle]
      );
      if (Number(staleRows[0]?.count) > 0) {
        console.log(`[Startup] Detected ${staleRows[0].count} stale baseline cycles. Running catch-up rollover for cycle ${currentCycle}...`);
        await baselineService.executeFullRolloverSequence(false);
      } else {
        await baselineService.recalculateRollingStats();
      }
    } catch (startupSyncErr: any) {
      console.warn('[Startup Warning] Baseline sync check warning:', startupSyncErr.message);
    }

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

    process.on('SIGTERM', () => {
      console.log('[Server] SIGTERM received. Shutting down server gracefully.');
      server.close(() => {
        console.log('[Server] Process terminated.');
      });
    });

  } catch (err) {
    console.error('[Fatal Startup Error]: Failed to start server:', err);
    process.exit(1);
  }
}

startServer();

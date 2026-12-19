const dotenv = require('dotenv');
dotenv.config();

const app = require('./app');
const pool = require('./config/db');

const PORT = process.env.PORT || 5000;

async function startServer() {
  try {
    // Execute idempotent PostgreSQL migrations on startup
    await pool.runMigrations();
    console.log('[Server] PostgreSQL database schema verified & ready.');

    // Ensure daily cycle baselines and rolling stats are up to date with active 5:30 AM IST cycle
    try {
      const baselineService = require('./services/baselineService');
      const leetcodeService = require('./services/leetcodeService');
      const currentCycle = leetcodeService.getCurrent530AmCycleKey();
      const [staleRows] = await pool.query(
        `SELECT COUNT(*) AS count FROM leetcode_stats WHERE baseline_cycle != ? OR baseline_cycle IS NULL`,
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

const cron = require('node-cron');
const pool = require('../config/db');
const baselineService = require('../services/baselineService');
const tenant = require('../platform/context');
const syncEngine = require('../services/syncEngine');

let isSyncRunning = false;

async function recoverDaily() {
  const cycle = require('../services/leetcodeService').getCurrent530AmCycleKey();
  const [stale] = await pool.query('SELECT 1 FROM leetcode_stats WHERE baseline_cycle < ? LIMIT 1', [cycle]);
  if (stale.length) await baselineService.executeFullRolloverSequence(false);
}

async function syncCollege(overdueOnly = false) {
  if (isSyncRunning) {
    console.log('[CronSync] Previous sync cycle still in progress, skipping.');
    return;
  }

  isSyncRunning = true;
  console.log(`[CronSync] Starting scheduled LeetCode sync cycle at ${new Date().toISOString()}...`);
  const startTime = Date.now();

  try {
    await recoverDaily();
    const [students] = await pool.query(
      `SELECT id, leetcode_username FROM students
       WHERE leetcode_username NOT LIKE 'NIL_%'
       AND (NOT ?::boolean OR last_synced_at IS NULL OR last_synced_at < NOW() - interval '6 hours')`,
      [overdueOnly],
    );

    console.log(`[CronSync] Found ${students.length} students to sync.`);

    if (students.length === 0) {
      console.log('[CronSync] No students to sync. Exiting cycle.');
      return;
    }

    // High-speed batched sync via the concurrency pool engine
    const result = await syncEngine.executeBatchSync(
      students,
      null, // global (all departments)
      (completed, total, successful, failed) => {
        // Optional fine-grained progress logging every 50 completions
        if (completed % 50 === 0 || completed === total) {
          console.log(`[CronSync] Progress: ${completed}/${total} (${successful} OK, ${failed} failed)`);
        }
      },
    );

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
    console.log(
      `[CronSync] Sync completed in ${elapsed}s: ${result.successful} success, ${result.failed} failed out of ${result.total} students.`,
    );
  } catch (err) {
    console.error('[CronSync] Error during cron execution:', err.message);
  } finally {
    isSyncRunning = false;
  }
}

async function runScheduledSync(overdueOnly = false) {
  try {
    await tenant.each(() => syncCollege(overdueOnly));
  } catch (err) {
    console.warn('[CronSync] Could not load colleges:', err.message);
  }
}
function initCronScheduler() {
  const hours = parseInt(process.env.CRON_INTERVAL_HOURS, 10) || 6;
  const cronExpression = `0 */${hours} * * *`;

  console.log(`[Scheduler] Initializing periodic sync cron with schedule: "${cronExpression}"`);
  cron.schedule(cronExpression, () => runScheduledSync(), { timezone: 'Asia/Kolkata' });

  // A failed rollover remains eligible for recovery instead of waiting a full day.
  cron.schedule(
    '7,22,37,52 * * * *',
    () =>
      require('../platform/context')
        .each(recoverDaily)
        .catch((err) => console.warn('[Daily recovery]', err.message)),
    { timezone: 'Asia/Kolkata' },
  );

  // Refresh before midnight UTC. On a cold start in this window, catch up once.
  cron.schedule('25 5 * * *', () => runScheduledSync(), { timezone: 'Asia/Kolkata' });
  const now = new Date();
  const beforeRollover = now.getUTCHours() === 23 && now.getUTCMinutes() >= 55;
  // If Render slept through a sync, refresh stale profiles after the HTTP server is up.
  void runScheduledSync(!beforeRollover);

  cron.schedule(
    '30 5 * * *',
    async () => {
      console.log('[Scheduler 05:30 AM IST] Triggering full daily rollover sequence...');
      try {
        await require('../platform/context').each(() => baselineService.executeFullRolloverSequence(false));
        await runScheduledSync();
      } catch (err) {
        console.error('[Scheduler 05:30 AM IST] Rollover error:', err);
      }
    },
    {
      timezone: 'Asia/Kolkata',
    },
  );
}

module.exports = {
  recoverDaily,
  initCronScheduler,
  runScheduledSync,
};

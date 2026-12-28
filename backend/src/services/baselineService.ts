const pool = require('../config/db');
const leetcodeService = require('./leetcodeService');

// Midnight UTC is exactly 05:30 IST. A recorded zero is a valid starting total.
function isBaselineMissing(row) {
  return !row?.baseline_cycle || row.daily_start_total == null;
}

function resolveDailyBaseline(currentTotal, row, date = new Date()) {
  const baselineCycle = leetcodeService.getCurrent530AmCycleKey(date);
  const missing = isBaselineMissing(row);
  const dailyStartTotal = Number(missing ? currentTotal :
    row.baseline_cycle === baselineCycle ? row.daily_start_total : row.total_solved);
  return { dailyStartTotal, baselineCycle, baselineMissing: missing,
    dailySolved: missing ? null : Math.max(0, Number(currentTotal) - dailyStartTotal) };
}

/**
 * Executes 5:30 AM IST daily reset across the database.
 * IDEMPOTENT: WHERE baseline_cycle < ? prevents double-fire on server restart.
 */
async function resetDailyBaselinesAt530Am(db = pool) {
  const currentCycle = leetcodeService.getCurrent530AmCycleKey();
  console.log(`[BaselineService] Executing 5:30 AM IST daily reset for cycle: ${currentCycle}...`);

  try {
    const [result] = await db.query(
      `UPDATE leetcode_stats 
       SET daily_start_total = total_solved,
           daily_solved = 0,
           baseline_cycle = ?,
           baseline_updated_at = last_total_at
       WHERE baseline_cycle < ?`,
      [currentCycle, currentCycle]
    );

    console.log(`[BaselineService] Reset daily baselines for ${result.affectedRows} student records (cycle: ${currentCycle}).`);
    if (result.affectedRows === 0) {
      console.log(`[BaselineService] Idempotency guard: reset already ran for cycle ${currentCycle}, skipping.`);
    }
    return { success: true, affected: result.affectedRows, cycle: currentCycle };
  } catch (err) {
    console.error('[BaselineService] Error during 5:30 AM daily baseline reset:', err);
    throw err;
  }
}

/**
 * Recalculate weekly_solved (last 7 days) and monthly_solved (last 30 days) for all students.
 */
async function recalculateRollingStats() {
  try {
    await pool.query(`
      UPDATE leetcode_stats ls
      SET weekly_solved = COALESCE((
            SELECT SUM(da.solved_count)
            FROM daily_activity da
            WHERE da.student_id = ls.student_id
              AND da.activity_date >= CURRENT_DATE - INTERVAL '6 days'
              AND da.activity_date < CURRENT_DATE
          ), 0) + GREATEST(
            COALESCE((SELECT da.solved_count FROM daily_activity da WHERE da.student_id = ls.student_id AND da.activity_date = CURRENT_DATE), 0),
            CASE WHEN ls.baseline_cycle = TO_CHAR(CURRENT_DATE, 'YYYY-MM-DD') THEN COALESCE(ls.daily_solved, 0) ELSE 0 END
          ),
          monthly_solved = COALESCE((
            SELECT SUM(da.solved_count)
            FROM daily_activity da
            WHERE da.student_id = ls.student_id
              AND da.activity_date >= CURRENT_DATE - INTERVAL '29 days'
              AND da.activity_date < CURRENT_DATE
          ), 0) + GREATEST(
            COALESCE((SELECT da.solved_count FROM daily_activity da WHERE da.student_id = ls.student_id AND da.activity_date = CURRENT_DATE), 0),
            CASE WHEN ls.baseline_cycle = TO_CHAR(CURRENT_DATE, 'YYYY-MM-DD') THEN COALESCE(ls.daily_solved, 0) ELSE 0 END
          )
    `);
    console.log('[BaselineService] Rolling weekly and monthly solved stats recalculated.');
  } catch (err) {
    console.error('[BaselineService] Error recalculating rolling stats:', err);
  }
}

/**
 * Executes full 05:30 AM IST rollover sequence:
 * 1. Seals Day D-1 -> captures ranking_snapshots
 * 2. Finalizes daily_activity for each student for closing cycle
 * 3. Resets daily baselines for Day D idempotently
 * 4. Recalculates rolling weekly and monthly solved counts
 * 5. Evaluates 3-day inactivity alerts for Proctors & HODs
 */
async function executeFullRolloverSequence(isDryRun = false) {
  const currentCycle = leetcodeService.getCurrent530AmCycleKey();
  console.log(`[BaselineService] Executing full 05:30 AM IST rollover sequence (Dry Run: ${isDryRun}, Cycle: ${currentCycle})...`);

  if (isDryRun) {
    const [stats] = await pool.query(`SELECT COUNT(student_id) AS total FROM leetcode_stats`);
    return {
      dryRun: true,
      cycle: currentCycle,
      message: `[Dry Run] Rollover sequence would process ${stats[0]?.total || 0} student records for cycle ${currentCycle}.`
    };
  }

  // Never advance the baseline if saving the closing day fails.
  const conn = await pool.getConnection();
  let snapshotRes, resetRes;
  try {
    await conn.beginTransaction();
    await conn.query('SELECT student_id FROM leetcode_stats WHERE baseline_cycle < ? ORDER BY student_id FOR UPDATE', [currentCycle]);
    snapshotRes = await require('./rankingSnapshotService').captureDailySnapshot(null, true, conn);
    await conn.query(`
      INSERT INTO daily_activity (student_id, activity_date, solved_count, submissions_count)
      SELECT student_id, baseline_cycle::date, greatest(0,total_solved-daily_start_total), 0
      FROM leetcode_stats WHERE baseline_cycle < ?
      ON CONFLICT (student_id, activity_date) DO UPDATE SET solved_count=EXCLUDED.solved_count
    `, [currentCycle]);
    resetRes = await resetDailyBaselinesAt530Am(conn);
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }

  // 4. Recalculate rolling stats (weekly & monthly)
  await recalculateRollingStats();

  // 5. Evaluate 3-day inactivity alerts
  const inactivityAlertService = require('./inactivityAlertService');
  const alertRes = await inactivityAlertService.evaluate3DayInactivityAlerts();

  return {
    dryRun: false,
    cycle: currentCycle,
    snapshots: snapshotRes,
    baselineReset: resetRes,
    inactivityAlerts: alertRes
  };
}

module.exports = {
  resolveDailyBaseline,
  resetDailyBaselinesAt530Am,

  isBaselineMissing,
  recalculateRollingStats,
  executeFullRolloverSequence
};

const pool = require('../config/db');

/**
 * Evaluates 3-day inactivity rule across all synchronized students.
 * Flags any student with 0 solved problems across D-3, D-2, D-1.
 * Routes alert to student's proctor and department HOD with 24h deduplication.
 */
async function evaluate3DayInactivityAlerts() {
  console.log('[InactivityAlertService] Running 3-day inactivity evaluation engine...');

  try {
    // 1. Fetch active students with proctor & department info
    const [students] = await pool.query(
      `SELECT s.id, s.roll_number, s.name, s.proctor_id, s.department_id,
              ls.total_solved, ls.daily_solved
       FROM students s
       JOIN leetcode_stats ls ON s.id = ls.student_id
       WHERE ls.last_fetch_status = 'OK'`
    );

    if (students.length === 0) {
      console.log('[InactivityAlertService] No active synchronized students to evaluate.');
      return { evaluated: 0, alertsGenerated: 0 };
    }

    let alertsGenerated = 0;
    let skippedDeduplicated = 0;

    for (const st of students) {
      // Fetch ranking snapshots for the last 3 days
      const [snapshots] = await pool.query(
        `SELECT snapshot_date, total_solved, easy_solved, medium_solved, hard_solved
         FROM ranking_snapshots
         WHERE student_id = ?
         ORDER BY snapshot_date DESC
         LIMIT 3`,
        [st.id]
      );

      let isInactive3Days = false;

      if (snapshots.length >= 3) {
        // If total_solved has not increased across the last 3 snapshot dates
        const latest = Number(snapshots[0].total_solved || 0);
        const oldest = Number(snapshots[snapshots.length - 1].total_solved || 0);
        if (latest - oldest === 0) {
          isInactive3Days = true;
        }
      } else if (snapshots.length > 0) {
        // Fallback: check if current daily_solved is 0 and snapshots total_solved hasn't grown
        const latest = Number(snapshots[0].total_solved || 0);
        if (st.total_solved <= latest && Number(st.daily_solved || 0) === 0) {
          isInactive3Days = true;
        }
      }

      if (isInactive3Days) {
        // Anti-Spam Filter: Check if an unacknowledged alert was created within the last 24 hours
        const [existingAlerts] = await pool.query(
          `SELECT id FROM alerts 
           WHERE student_id = ? AND alert_type = 'inactivity_3_days' 
             AND status = 'Unacknowledged'
             AND created_at >= CURRENT_TIMESTAMP - INTERVAL '24 hours'`,
          [st.id]
        );

        if (existingAlerts.length > 0) {
          skippedDeduplicated++;
          continue;
        }

        // Generate alert
        const title = '3-Day Inactivity Warning';
        const message = `Student ${st.name} (${st.roll_number}) has solved 0 problems for 3 consecutive days.`;

        await pool.query(
          `INSERT INTO alerts 
            (student_id, proctor_id, department_id, alert_type, title, message, status, created_at)
           VALUES (?, ?, ?, 'inactivity_3_days', ?, ?, 'Unacknowledged', CURRENT_TIMESTAMP)`,
          [st.id, st.proctor_id || null, st.department_id || null, title, message]
        );

        alertsGenerated++;
      }
    }

    console.log(
      `[InactivityAlertService] Completed evaluation: ${alertsGenerated} alerts generated, ${skippedDeduplicated} deduplicated across ${students.length} students.`
    );

    return {
      evaluated: students.length,
      alertsGenerated,
      skippedDeduplicated
    };
  } catch (err) {
    console.error('[InactivityAlertService] Error during inactivity evaluation:', err);
    throw err;
  }
}

module.exports = {
  evaluate3DayInactivityAlerts
};

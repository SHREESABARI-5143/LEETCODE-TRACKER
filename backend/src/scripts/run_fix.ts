const pool = require('../config/db');

async function backfillAndFix() {
  // Clear daily_activity to rebuild cleanly
  await pool.query(`DELETE FROM daily_activity`);

  console.log('1. Fetching all ranking snapshots with TO_CHAR...');
  const [snaps] = await pool.query(`
    SELECT student_id, TO_CHAR(snapshot_date, 'YYYY-MM-DD') AS s_date, total_solved, easy_solved, medium_solved, hard_solved, ranking
    FROM ranking_snapshots
    ORDER BY student_id, snapshot_date ASC
  `);

  console.log(`Found ${snaps.length} snapshots in ranking_snapshots.`);

  // Group by student
  const byStudent = new Map();
  for (const s of snaps) {
    if (!byStudent.has(s.student_id)) byStudent.set(s.student_id, []);
    byStudent.get(s.student_id).push(s);
  }

  // Insert daily_activity records based on snapshot transitions
  console.log('2. Inserting daily_activity records from snapshot transitions...');
  let daCount = 0;
  for (const [studentId, studentSnaps] of byStudent.entries()) {
    for (let i = 0; i < studentSnaps.length; i++) {
      const cur = studentSnaps[i];
      const prev = i > 0 ? studentSnaps[i - 1] : null;
      const dateStr = cur.s_date;
      const delta = prev ? Math.max(0, cur.total_solved - prev.total_solved) : 0;

      await pool.query(`
        INSERT INTO daily_activity (student_id, activity_date, solved_count, submissions_count)
        VALUES (?, CAST(? AS DATE), ?, ?)
        ON CONFLICT (student_id, activity_date) DO UPDATE SET
          solved_count = EXCLUDED.solved_count
      `, [studentId, dateStr, delta, delta]);
      daCount++;
    }
  }
  console.log(`Populated ${daCount} daily_activity rows cleanly.`);

  // 4. Update weekly_solved (last 7 days: 2026-10-12 to 2026-10-18) and monthly_solved...
  console.log('3. Updating weekly_solved (last 7 days) and monthly_solved...');
  const [allStudents] = await pool.query(`SELECT id FROM students`);
  for (const st of allStudents) {
    // 7 days solved: sum of daily_activity from 2026-10-12 to 2026-10-18
    const [wRes] = await pool.query(`
      SELECT COALESCE(SUM(solved_count), 0) AS week_solved
      FROM daily_activity
      WHERE student_id = ? AND activity_date >= '2026-10-12' AND activity_date <= '2026-10-18'
    `, [st.id]);

    // 30 days solved: sum of daily_activity from 2026-09-18 to 2026-10-18
    const [mRes] = await pool.query(`
      SELECT COALESCE(SUM(solved_count), 0) AS month_solved
      FROM daily_activity
      WHERE student_id = ? AND activity_date >= '2026-09-18' AND activity_date <= '2026-10-18'
    `, [st.id]);

    const weekSolved = Number(wRes[0]?.week_solved) || 0;
    const monthSolved = Number(mRes[0]?.month_solved) || 0;

    await pool.query(`
      UPDATE leetcode_stats
      SET weekly_solved = ?,
          monthly_solved = ?
      WHERE student_id = ?
    `, [weekSolved, monthSolved, st.id]);
  }

  // 5. Check sample students
  const [samples] = await pool.query(`
    SELECT s.roll_number, s.name, ls.total_solved, ls.daily_start_total, ls.baseline_cycle, ls.daily_solved, ls.weekly_solved, ls.monthly_solved
    FROM students s
    JOIN leetcode_stats ls ON s.id = ls.student_id
    WHERE s.roll_number IN ('732225CS044', '732225CS027', '732225CS001', '732225CS043', '732225CS020', '23CS025')
  `);
  console.log('Sample students updated stats:');
  console.table(samples);

  process.exit(0);
}

backfillAndFix().catch(e => { console.error(e); process.exit(1); });

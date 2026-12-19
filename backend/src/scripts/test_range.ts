const pool = require('../config/db');

async function testRange() {
  const [students] = await pool.query(`
    SELECT s.id, s.roll_number, s.name, ls.total_solved, ls.daily_start_total, ls.daily_solved
    FROM students s
    JOIN leetcode_stats ls ON s.id = ls.student_id
    WHERE s.roll_number IN ('732225CS044', '732225CS027', '732225CS001', '732225CS043', '732225CS020', '23CS025')
  `);

  const studentIds = students.map(s => s.id);

  const [snaps] = await pool.query(`
    SELECT student_id, snapshot_date, total_solved
    FROM ranking_snapshots
    WHERE student_id IN (${studentIds.map(() => '?').join(',')})
      AND snapshot_date >= '2026-10-10'
    ORDER BY student_id, snapshot_date ASC
  `, studentIds);

  console.log('Students:');
  console.table(students);

  console.log('Snapshots since 2026-10-10:');
  console.table(snaps.map(s => ({
    student_id: s.student_id,
    date: s.snapshot_date.toISOString().split('T')[0],
    total_solved: s.total_solved
  })));

  process.exit(0);
}

testRange().catch(e => { console.error(e); process.exit(1); });

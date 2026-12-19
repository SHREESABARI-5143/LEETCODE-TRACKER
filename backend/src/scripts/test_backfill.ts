const pool = require('../config/db');

async function testDailyActivityBackfill() {
  console.log('Testing daily_activity calculation...');

  // Get all snapshots ordered by student and date
  const [snaps] = await pool.query(`
    SELECT student_id, snapshot_date, total_solved
    FROM ranking_snapshots
    ORDER BY student_id, snapshot_date ASC
  `);

  console.log(`Total snapshots in DB: ${snaps.length}`);

  const byStudent = new Map();
  for (const s of snaps) {
    if (!byStudent.has(s.student_id)) byStudent.set(s.student_id, []);
    byStudent.get(s.student_id).push({
      date: s.snapshot_date.toISOString().split('T')[0],
      total: Number(s.total_solved)
    });
  }

  let totalDeltas = 0;
  const sampleStudent = 501; // DHIVAGAR S
  const dhivaHistory = byStudent.get(sampleStudent) || [];
  console.log('DHIVAGAR S snapshot history:');
  for (let i = 0; i < dhivaHistory.length; i++) {
    const cur = dhivaHistory[i];
    const prev = i > 0 ? dhivaHistory[i - 1] : null;
    const delta = prev ? Math.max(0, cur.total - prev.total) : 0;
    console.log(`  Date: ${cur.date} | Total: ${cur.total} | Delta Solved: +${delta}`);
  }

  // Also check student 501 current stats
  const [curr] = await pool.query(`SELECT total_solved, daily_solved, baseline_cycle FROM leetcode_stats WHERE student_id = 501`);
  console.log('DHIVAGAR S current stats in leetcode_stats:', curr[0]);

  process.exit(0);
}

testDailyActivityBackfill().catch(e => { console.error(e); process.exit(1); });

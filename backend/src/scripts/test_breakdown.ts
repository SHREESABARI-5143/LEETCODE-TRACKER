const pool = require('../config/db');

async function testBreakdownQuery() {
  const startDate = '2026-10-12';
  const endDate = '2026-10-18';
  const studentIds = [501, 484, 458, 500, 477, 20];

  // 1. Generate dates list
  const dates = [];
  const curr = new Date(startDate);
  const end = new Date(endDate);
  while (curr <= end) {
    dates.push(curr.toISOString().split('T')[0]);
    curr.setDate(curr.getDate() + 1);
  }

  // 2. Fetch daily_activity for these students in this range
  const [actRows] = await pool.query(`
    SELECT student_id, activity_date, solved_count
    FROM daily_activity
    WHERE student_id IN (${studentIds.map(() => '?').join(',')})
      AND activity_date >= ? AND activity_date <= ?
  `, [...studentIds, startDate, endDate]);

  // 3. Fetch snapshots on or before endDate
  const [snapRows] = await pool.query(`
    SELECT student_id, snapshot_date, total_solved
    FROM ranking_snapshots
    WHERE student_id IN (${studentIds.map(() => '?').join(',')})
      AND snapshot_date <= ?
    ORDER BY student_id, snapshot_date ASC
  `, [...studentIds, endDate]);

  // 4. Fetch current stats
  const [statsRows] = await pool.query(`
    SELECT student_id, total_solved, daily_solved, baseline_cycle
    FROM leetcode_stats
    WHERE student_id IN (${studentIds.map(() => '?').join(',')})
  `, studentIds);

  const actMap = new Map();
  for (const r of actRows) {
    const dStr = r.activity_date.toISOString().split('T')[0];
    actMap.set(`${r.student_id}_${dStr}`, Number(r.solved_count));
  }

  const snapMap = new Map();
  for (const s of snapRows) {
    if (!snapMap.has(s.student_id)) snapMap.set(s.student_id, []);
    snapMap.get(s.student_id).push({
      date: s.snapshot_date.toISOString().split('T')[0],
      total: Number(s.total_solved)
    });
  }

  const statsMap = new Map();
  for (const s of statsRows) {
    statsMap.set(s.student_id, s);
  }

  const todayStr = new Date().toISOString().split('T')[0];

  for (const sid of studentIds) {
    const st = statsMap.get(sid);
    const snaps = snapMap.get(sid) || [];

    const breakdown = dates.map(d => {
      let solved = actMap.get(`${sid}_${d}`) || 0;
      if (d === todayStr && st) {
        // live today solved only if baseline_cycle is current date
        const liveToday = st.baseline_cycle === todayStr ? Number(st.daily_solved || 0) : 0;
        solved = Math.max(solved, liveToday);
      }

      // Determine total on this day:
      // If snapshot exists on date d:
      const exactSnap = snaps.find(s => s.date === d);
      let totalOnDay = exactSnap ? exactSnap.total : null;
      if (totalOnDay === null) {
        if (d >= todayStr && st) {
          totalOnDay = Number(st.total_solved);
        } else {
          // find latest snapshot on or before date d
          const prevSnaps = snaps.filter(s => s.date <= d);
          if (prevSnaps.length > 0) {
            totalOnDay = prevSnaps[prevSnaps.length - 1].total;
          } else {
            totalOnDay = snaps[0] ? snaps[0].total : (st ? Number(st.total_solved) : 0);
          }
        }
      }

      return { date: d, solved, totalOnDay };
    });

    const rangeSolved = breakdown.reduce((sum, b) => sum + b.solved, 0);
    console.log(`Student ${sid} Breakdown (Range Solved: +${rangeSolved}):`);
    console.table(breakdown);
  }

  process.exit(0);
}

testBreakdownQuery().catch(e => { console.error(e); process.exit(1); });

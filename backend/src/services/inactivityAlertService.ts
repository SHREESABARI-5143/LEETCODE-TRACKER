const pool = require('../config/db');

// One database round trip instead of up to three per student on a cold start.
async function evaluate3DayInactivityAlerts() {
  const [[counts]] = await pool.query(`
    WITH observed AS (
      SELECT s.id,s.name,s.roll_number,s.proctor_id,s.department_id,
             ls.total_solved,ls.daily_solved,recent.totals
        FROM students s JOIN leetcode_stats ls ON ls.student_id=s.id
        CROSS JOIN LATERAL (
          SELECT array_agg(coalesce(last_three.total_solved,0) ORDER BY last_three.snapshot_date DESC) totals
          FROM (SELECT snapshot_date,total_solved FROM ranking_snapshots
                WHERE student_id=s.id ORDER BY snapshot_date DESC LIMIT 3) last_three
        ) recent
       WHERE ls.last_fetch_status='OK'
    ), inactive AS (
      SELECT * FROM observed WHERE CASE WHEN cardinality(totals)=3
        THEN totals[1]=totals[3]
        ELSE total_solved<=totals[1] AND coalesce(daily_solved,0)=0 END
    ), inserted AS (
      INSERT INTO alerts(student_id,proctor_id,department_id,alert_type,title,message,status,created_at)
      SELECT i.id,i.proctor_id,i.department_id,'inactivity_3_days','3-Day Inactivity Warning',
        concat('Student ',i.name,' (',i.roll_number,') has solved 0 problems for 3 consecutive days.'),
        'Unacknowledged',CURRENT_TIMESTAMP
      FROM inactive i WHERE NOT EXISTS (
        SELECT 1 FROM alerts a WHERE a.student_id=i.id AND a.alert_type='inactivity_3_days'
        AND a.status='Unacknowledged' AND a.created_at>=CURRENT_TIMESTAMP-INTERVAL '24 hours'
      ) RETURNING student_id
    )
    SELECT (SELECT count(*) FROM observed)::int AS evaluated,
           (SELECT count(*) FROM inserted)::int AS generated,
           (SELECT count(*) FROM inactive)::int AS candidates
  `);
  return {
    evaluated: counts.evaluated,
    alertsGenerated: counts.generated,
    skippedDeduplicated: counts.candidates - counts.generated,
  };
}

module.exports = { evaluate3DayInactivityAlerts };

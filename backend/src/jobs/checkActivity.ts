const pool = require('../config/db');
const leetcodeService = require('../services/leetcodeService');

async function checkActivity() {
  const currentCycle = leetcodeService.getCurrent530AmCycleKey();
  console.log(`\n======================================================`);
  console.log(`   CodeTrack Active Daily Cycle Check: ${currentCycle}`);
  console.log(`======================================================\n`);

  try {
    const [summaryRows] = await pool.query(
      `SELECT 
         COUNT(s.id) AS total_students,
         COUNT(CASE WHEN ls.daily_solved > 0 THEN 1 END) AS active_today,
         SUM(COALESCE(ls.daily_solved, 0)) AS total_daily_solved,
         MAX(COALESCE(ls.daily_solved, 0)) AS max_daily_solved
       FROM students s
       JOIN leetcode_stats ls ON s.id = ls.student_id`
    );

    const sum = summaryRows[0];
    console.log(`Current Cycle Key:      ${currentCycle}`);
    console.log(`Total Students:         ${sum.total_students}`);
    console.log(`Students Solved Today:  ${sum.active_today}`);
    console.log(`Total Problems Solved:  ${sum.total_daily_solved}`);
    console.log(`Max Solved by 1 Student:${sum.max_daily_solved}`);

    const [topPerformers] = await pool.query(
      `SELECT s.roll_number, s.name, s.year_of_study, ls.daily_solved, ls.total_solved, ls.ranking
       FROM students s
       JOIN leetcode_stats ls ON s.id = ls.student_id
       WHERE ls.daily_solved > 0
       ORDER BY ls.daily_solved DESC, ls.total_solved DESC, COALESCE(ls.ranking, 9999999) ASC, s.roll_number ASC
       LIMIT 10`
    );

    console.log(`\nTop Daily Performers (Active Cycle ${currentCycle}):`);
    console.log(`------------------------------------------------------`);
    topPerformers.forEach((st: any, idx: number) => {
      console.log(
        `#${idx + 1} | ${st.roll_number} | ${st.name.padEnd(22)} | Year ${st.year_of_study} | Today: ${st.daily_solved} solved | Total: ${st.total_solved}`
      );
    });

    process.exit(0);
  } catch (err) {
    console.error('Error during activity check:', err);
    process.exit(1);
  }
}

checkActivity();

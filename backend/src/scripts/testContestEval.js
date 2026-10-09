const pool = require('../config/db');
const leetcodeService = require('../services/leetcodeService');

async function testContestEval() {
  // Get contest 20 items
  const [items] = await pool.query(
    'SELECT id, input_title, resolved_slug, resolved_title FROM question_list_items WHERE question_list_id = 20 ORDER BY id ASC'
  );
  console.log('CONTEST 20 ITEMS:', items);

  const usernames = ['balahariharan003', 'Kavinkumar18', 'SHANMUGAVEL_R'];
  for (const uname of usernames) {
    const res = await leetcodeService.fetchUserLeetcodeStats(uname);
    if (res.status === 'OK' && res.data) {
      console.log(`\n--- ${uname} ---`);
      console.log('Contest History count:', res.data.contest_history?.length);
      const matchContest = res.data.contest_history?.find(c => c.contestName.includes('520') || c.contestName.includes('Weekly Contest 520'));
      console.log('Matching Contest 520 entry:', matchContest);
      console.log('Recent AC Submissions count:', res.data.recent_ac_submissions?.length);
    }
  }
  process.exit(0);
}

testContestEval();

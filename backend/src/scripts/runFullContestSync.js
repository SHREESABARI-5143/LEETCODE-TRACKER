const pool = require('../config/db');
const leetcodeService = require('../services/leetcodeService');

function evaluateStudentContestProblems({
  studentId,
  username,
  contestNumber,
  contestType,
  contestName,
  contestItems,
  contestHistory = [],
  recentAcSubmissions = []
}) {
  const itemResults = [];
  
  let matchedContestEntry = null;
  const num = contestNumber ? parseInt(contestNumber, 10) : null;
  const typeNorm = (contestType || '').toString().toUpperCase().trim();
  const searchTitle = contestName ? contestName.toLowerCase().trim() : '';

  if (contestHistory && Array.isArray(contestHistory)) {
    matchedContestEntry = contestHistory.find((c) => {
      if (!c.contestName) return false;
      const cNameLower = c.contestName.toLowerCase().trim();
      if (searchTitle && cNameLower === searchTitle) return true;
      if (num) {
        const numMatch = cNameLower.match(/\d+/);
        const entryNum = numMatch ? parseInt(numMatch[0], 10) : null;
        const entryIsBiweekly = cNameLower.includes('biweekly');
        const isBiweeklyTarget = typeNorm.includes('BIWEEKLY') || searchTitle.includes('biweekly');
        if (entryNum === num && entryIsBiweekly === isBiweeklyTarget) return true;
      }
      return false;
    });
  }

  const contestProblemsSolvedCount = matchedContestEntry ? Number(matchedContestEntry.problemsSolved || 0) : 0;
  const contestAttended = matchedContestEntry ? Boolean(matchedContestEntry.attended || contestProblemsSolvedCount > 0) : false;

  const targetSlugs = new Set(contestItems.map((item) => item.resolved_slug).filter(Boolean));
  const recentAcMap = new Map();
  if (recentAcSubmissions && Array.isArray(recentAcSubmissions)) {
    for (const sub of recentAcSubmissions) {
      if (sub && sub.titleSlug && targetSlugs.has(sub.titleSlug)) {
        recentAcMap.set(sub.titleSlug, {
          solved: true,
          solved_at: sub.timestamp ? new Date(Number(sub.timestamp) * 1000) : new Date(),
          verified_via: 'recent_ac_submissions'
        });
      }
    }
  }

  for (let idx = 0; idx < contestItems.length; idx++) {
    const item = contestItems[idx];
    const orderNum = idx + 1;

    let solved = false;
    let solvedAt = null;
    let verifiedVia = 'graphql_progress_check';

    if (contestAttended && orderNum <= contestProblemsSolvedCount) {
      solved = true;
      solvedAt = matchedContestEntry.contestDate ? new Date(matchedContestEntry.contestDate) : new Date();
      verifiedVia = 'contest_participation';
    }

    if (!solved && item.resolved_slug && recentAcMap.has(item.resolved_slug)) {
      const acInfo = recentAcMap.get(item.resolved_slug);
      solved = acInfo.solved;
      solvedAt = acInfo.solved_at;
      verifiedVia = acInfo.verified_via;
    }

    itemResults.push({
      studentId,
      questionListItemId: item.id,
      solved,
      solvedAt,
      verifiedVia
    });
  }

  return {
    contestAttended,
    contestProblemsSolvedCount,
    itemResults
  };
}

async function runFullSync() {
  const [contests] = await pool.query('SELECT * FROM question_lists ORDER BY id DESC LIMIT 1');
  const contest = contests[0];
  console.log('Evaluating Latest Contest:', contest.name, '(ID:', contest.id, ', Number:', contest.contest_number, ')');

  const [items] = await pool.query('SELECT * FROM question_list_items WHERE question_list_id = ? ORDER BY id ASC', [contest.id]);
  console.log('Contest Items:', items.map(i => i.resolved_slug || i.input_title));

  const [students] = await pool.query(`
    SELECT s.id, s.name, s.roll_number, s.leetcode_username 
    FROM students s 
    WHERE s.leetcode_username IS NOT NULL 
      AND TRIM(s.leetcode_username) != '' 
      AND s.leetcode_username NOT LIKE 'NIL%' 
      AND UPPER(TRIM(s.leetcode_username)) != 'NIL'
  `);

  console.log(`Found ${students.length} valid students in database.`);

  let totalAttended = 0;
  let totalSolvedCount = 0;
  const attendedList = [];

  const CONCURRENCY = 30;
  let nextIdx = 0;

  async function worker() {
    while (nextIdx < students.length) {
      const st = students[nextIdx++];
      try {
        const res = await leetcodeService.fetchUserLeetcodeStats(st.leetcode_username);
        if (res.status === 'OK' && res.data) {
          const evalRes = evaluateStudentContestProblems({
            studentId: st.id,
            username: st.leetcode_username,
            contestNumber: contest.contest_number,
            contestType: contest.contest_type,
            contestName: contest.name,
            contestItems: items,
            contestHistory: res.data.contest_history,
            recentAcSubmissions: res.data.recent_ac_submissions
          });

          const solvedNum = evalRes.itemResults.filter(r => r.solved).length;
          if (evalRes.contestAttended || solvedNum > 0) {
            totalAttended++;
            totalSolvedCount += solvedNum;
            attendedList.push({
              name: st.name,
              roll: st.roll_number,
              username: st.leetcode_username,
              solved: solvedNum,
              contestSolved: evalRes.contestProblemsSolvedCount
            });
          }

          // Insert into student_question_status
          for (const er of evalRes.itemResults) {
            await pool.query(
              `INSERT INTO student_question_status 
                (student_id, question_list_item_id, solved, solved_at, checked_at, verified_via)
               VALUES (?, ?, ?, ?, NOW(), ?)
               ON DUPLICATE KEY UPDATE 
                solved = VALUES(solved), 
                solved_at = VALUES(solved_at), 
                checked_at = NOW(), 
                verified_via = VALUES(verified_via)`,
              [st.id, er.questionListItemId, er.solved ? 1 : 0, er.solvedAt, er.verifiedVia]
            );
          }
        }
      } catch (e) {
        console.error(st.leetcode_username, e.message);
      }
    }
  }

  const workers = Array.from({ length: CONCURRENCY }, () => worker());
  await Promise.allSettled(workers);

  console.log('\n=== FULL SYNC SUMMARY ===');
  console.log(`Total Students Checked: ${students.length}`);
  console.log(`Attended Students: ${totalAttended}`);
  console.log('Attended Student Details:', JSON.stringify(attendedList, null, 2));

  process.exit(0);
}

runFullSync();

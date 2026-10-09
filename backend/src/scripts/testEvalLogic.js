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

async function runTest() {
  const [contests] = await pool.query('SELECT * FROM question_lists WHERE id = 20');
  const contest = contests[0];
  const [items] = await pool.query('SELECT * FROM question_list_items WHERE question_list_id = 20 ORDER BY id ASC');

  const usernames = ['balahariharan003', 'Kavinkumar18', 'SHANMUGAVEL_R'];
  for (const uname of usernames) {
    const res = await leetcodeService.fetchUserLeetcodeStats(uname);
    if (res.status === 'OK' && res.data) {
      const evalRes = evaluateStudentContestProblems({
        studentId: 1,
        username: uname,
        contestNumber: contest.contest_number,
        contestType: contest.contest_type,
        contestName: contest.name,
        contestItems: items,
        contestHistory: res.data.contest_history,
        recentAcSubmissions: res.data.recent_ac_submissions
      });
      console.log(`\n=== RESULTS FOR ${uname} ===`);
      console.log('Attended:', evalRes.contestAttended);
      console.log('Problems Solved:', evalRes.contestProblemsSolvedCount);
      console.log('Item Results:', evalRes.itemResults);
    }
  }
  process.exit(0);
}

runTest();

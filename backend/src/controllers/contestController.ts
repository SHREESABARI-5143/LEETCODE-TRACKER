const pool = require('../config/db');
const problemResolverService = require('../services/problemResolverService');
const leetcodeService = require('../services/leetcodeService');
const baselineService = require('../services/baselineService');
const rankingSnapshotService = require('../services/rankingSnapshotService');
const xlsx = require('xlsx');
const historyService = require('../services/contestHistory');

// Keep missing results distinct from a checked account with zero solves.
async function contestResults(whereSql,params) {
  const [rows] = await pool.query(`
    WITH scoped AS (SELECT s.id,lower(s.leetcode_username) AS handle FROM students s ${whereSql}),
    answers AS (
      SELECT i.question_list_id AS qid,a.student_id AS sid,
        count(*) FILTER (WHERE a.solved)::int AS solves
      FROM student_question_status a JOIN question_list_items i ON a.question_list_item_id=i.id
      JOIN scoped s ON s.id=a.student_id GROUP BY 1,2
    ), history AS (
      SELECT h.* FROM contest_history_totals h JOIN scoped s ON s.id=h.student_id AND s.handle=h.username
    )
    SELECT coalesce(a.qid,h.question_list_id) AS qid,coalesce(a.sid,h.student_id) AS sid,
      coalesce(h.solved_count,a.solves) AS solves,coalesce(h.attended,a.solves>0) AS attended,
      h.contest_rank, h.source
    FROM answers a FULL JOIN history h ON a.sid=h.student_id AND a.qid=h.question_list_id
  `,params);
  const byContest = new Map();
  for (const row of rows) {
    if (!byContest.has(row.qid)) byContest.set(row.qid,new Map());
    byContest.get(row.qid).set(row.sid,row);
  }
  return byContest;
}

function slugify(text) {
  return (text || '')
    .toString()
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * 1. GET /api/v1/analytics/contests/upcoming
 * Fetches the next upcoming LeetCode contest from LeetCode's topTwoContests API.
 * Falls back to date-based calculation if the API is unreachable.
 */
async function getUpcomingContest(req, res, next) {
  try {
    // Try fetching from LeetCode's live API first
    try {
      const axios = require('axios');
      const apiRes = await axios.post(
        'https://leetcode.com/graphql',
        {
          query: `{
            topTwoContests {
              title
              titleSlug
              startTime
              duration
            }
          }`
        },
        {
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            'Referer': 'https://leetcode.com/'
          },
          timeout: 8000
        }
      );

      const contests = apiRes.data?.data?.topTwoContests || [];
      const now = Math.floor(Date.now() / 1000);

      // Sort contests by startTime ascending so earlier or currently active contest comes first
      const sortedContests = [...contests].sort((a, b) => a.startTime - b.startTime);

      // 1. Pick currently live contest if one is active right now
      let selected = sortedContests.find(c => now >= c.startTime && now <= c.startTime + c.duration);
      // 2. Or pick the nearest upcoming contest
      if (!selected) {
        selected = sortedContests.find(c => c.startTime > now);
      }
      // 3. Fallback to first available in array
      if (!selected && sortedContests.length > 0) selected = sortedContests[0];

      if (selected) {
        const numberMatch = selected.title.match(/\d+/);
        const contestNumber = numberMatch ? parseInt(numberMatch[0], 10) : null;
        const isBiweekly = selected.titleSlug.includes('biweekly');

        return res.json({
          success: true,
          data: {
            contestName: selected.title,
            contestNumber,
            contestType: isBiweekly ? 'biweekly' : 'weekly',
            startTime: new Date(selected.startTime * 1000).toISOString()
          }
        });
      }
    } catch (apiErr) {
      // API failed, fall back to calculation
      console.warn('[getUpcomingContest] LeetCode API failed, using fallback:', apiErr.message);
    }

    // Fallback: calculate next Sunday 8:00 AM IST for Weekly Contest
    const now = new Date();
    const nextSunday = new Date(now);
    const day = nextSunday.getDay();
    const diff = (7 - day) % 7;
    nextSunday.setDate(nextSunday.getDate() + (diff === 0 && (now.getUTCHours() > 4 || (now.getUTCHours() === 4 && now.getUTCMinutes() > 0)) ? 7 : diff));
    nextSunday.setUTCHours(2, 30, 0, 0); // 08:00 AM IST

    const [latestRows] = await pool.query(
      `SELECT contest_number FROM question_lists WHERE contest_type = 'weekly' AND contest_number IS NOT NULL ORDER BY contest_number DESC LIMIT 1`
    );
    const lastNum = latestRows[0]?.contest_number || 519;
    const nextContestNumber = lastNum + 1;

    res.json({
      success: true,
      data: {
        contestName: `Weekly Contest ${nextContestNumber}`,
        contestNumber: nextContestNumber,
        contestType: 'weekly',
        startTime: nextSunday.toISOString()
      }
    });
  } catch (err) {
    next(err);
  }
}

/**
 * 2. POST /api/v1/analytics/contests/verify-question
 * Verifies a question title against LeetCode problem catalog or generates clean slug
 */
async function verifyQuestion(req, res, next) {
  try {
    const { title } = req.body;
    if (!title || !title.trim()) {
      return res.status(400).json({ success: false, error: { message: 'Problem title is required.' } });
    }

    const trimmed = title.trim();
    const resolved = await problemResolverService.resolveProblemName(trimmed);

    const generatedSlug = slugify(trimmed);
    const finalSlug = resolved.resolved_slug || generatedSlug;
    const difficulty = resolved.difficulty || 'Medium';

    res.json({
      success: true,
      data: {
        title: resolved.resolved_title || trimmed,
        slug: finalSlug,
        difficulty,
        verified: resolved.resolution_status === 'Resolved'
      }
    });
  } catch (err) {
    next(err);
  }
}

/**
 * 3. POST /api/v1/analytics/contests/match-slug
 */
async function matchSlug(req, res, next) {
  try {
    const { title, contestSlug } = req.body;
    if (!title) {
      return res.status(400).json({ success: false, error: { message: 'Title is required.' } });
    }

    const trimmed = title.trim();
    const resolved = await problemResolverService.resolveProblemName(trimmed);
    const genSlug = slugify(trimmed);

    let matchType = 'unresolved';
    let confidence = 0;

    if (resolved.resolution_status === 'Resolved') {
      matchType = resolved.resolved_slug === genSlug ? 'exact' : 'normalized';
      confidence = 95;
    } else if (resolved.resolution_candidates && resolved.resolution_candidates.length > 0) {
      matchType = 'fuzzy';
      confidence = 70;
    } else {
      confidence = 50;
    }

    res.json({
      success: true,
      data: {
        originalTitle: trimmed,
        normalizedTitle: resolved.resolved_title || trimmed,
        generatedSlug: genSlug,
        matchedSlug: resolved.resolved_slug || genSlug,
        matchType,
        confidence
      }
    });
  } catch (err) {
    next(err);
  }
}

/**
 * 4. POST /api/v1/analytics/contests
 * Creates a contest and its problems
 */
async function createContest(req, res, next) {
  try {
    const {
      contestName,
      contestNumber,
      contestType: suppliedType = 'weekly',
      startTime,
      questions = []
    } = req.body;

    if (!contestName || !contestName.trim()) {
      return res.status(400).json({ success: false, error: { message: 'Contest name is required.' } });
    }

    const parsed = historyService.identity(contestName);
    const contestType = parsed?.type || suppliedType;
    const trimmedName = parsed?.name || contestName.trim();
    if (parsed && contestNumber && Number(contestNumber) !== parsed.number) {
      return res.status(400).json({success:false,error:{message:'Contest name and number must match.'}});
    }
    const contestSlug = slugify(trimmedName);
    const num = parsed?.number ?? (contestNumber ? parseInt(contestNumber, 10) : null);
    const targetDeptId = req.scope?.isGlobal ? null : req.scope?.userDepartmentId || 1;
    const contestDate = startTime ? new Date(startTime) : new Date();

    // Check if contest already exists
    const [existing] = await pool.query(
      'SELECT id FROM question_lists WHERE name = ? OR (contest_number = ? AND contest_type = ?)',
      [trimmedName, num, contestType]
    );

    let contestId;
    if (existing.length > 0) {
      contestId = existing[0].id;
      await pool.query(
        'UPDATE question_lists SET name = ?, contest_number = ?, contest_type = ?, department_id = ?, created_at = ?, manual_questions=TRUE WHERE id = ?',
        [trimmedName, num, contestType, targetDeptId, contestDate, contestId]
      );
      // Clean up previous child relations safely
      await pool.query(
        `DELETE FROM student_question_status 
         WHERE question_list_item_id IN (
           SELECT id FROM question_list_items WHERE question_list_id = ?
         )`,
        [contestId]
      );
      await pool.query('DELETE FROM question_list_items WHERE question_list_id = ?', [contestId]);
    } else {
      const [inserted] = await pool.query(
        'INSERT INTO question_lists (name, contest_number, contest_type, department_id, created_at, manual_questions) VALUES (?, ?, ?, ?, ?,TRUE) RETURNING id',
        [trimmedName, num, contestType, targetDeptId, contestDate]
      );
      contestId = inserted.insertId;
    }

    // Insert question items
    for (let idx = 0; idx < questions.length; idx++) {
      const q = questions[idx];
      const qTitle = (q.title || `Question ${idx + 1}`).trim();
      const qSlug = q.slug ? slugify(q.slug) : slugify(qTitle);
      const qDiff = q.difficulty || (idx === 0 ? 'Easy' : idx === 3 ? 'Hard' : 'Medium');

      await pool.query(
        `INSERT INTO question_list_items 
          (question_list_id, input_title, resolved_slug, resolved_title, difficulty, resolution_status, created_at)
         VALUES (?, ?, ?, ?, ?, 'Resolved', NOW())`,
        [contestId, qTitle, qSlug, qTitle, qDiff]
      );
    }

    // Automatically check student submissions for this contest in background
    setTimeout(async () => {
      try {
        const [items] = await pool.query(
          'SELECT id, resolved_slug, resolved_title FROM question_list_items WHERE question_list_id = ? AND resolved_slug IS NOT NULL',
          [contestId]
        );
        const [students] = await pool.query(
          `SELECT s.id, s.leetcode_username FROM students s 
           WHERE s.leetcode_username IS NOT NULL 
             AND TRIM(s.leetcode_username) != '' 
             AND s.leetcode_username NOT LIKE 'NIL%' 
             AND UPPER(TRIM(s.leetcode_username)) != 'NIL'`
        );
        if (students.length > 0 && items.length > 0) {
          const syncEngine = require('../services/syncEngine');
          await syncEngine.evaluateQuestionListFast(students, items);
        }
      } catch (bgErr) {
        console.warn('[Contest Background Eval Notice]:', bgErr.message);
      }
    }, 100);

    res.status(201).json({
      success: true,
      data: {
        id: contestId,
        contestName: trimmedName,
        contestSlug,
        contestNumber: num,
        contestType,
        questionsCount: questions.length
      }
    });
  } catch (err) {
    next(err);
  }
}

/**
 * 5. GET /api/v1/analytics/contests
 * Lists all contests with historical summary and student attendance
 */
async function getContests(req, res, next) {
  try {
    const yearParam = req.query.year;
    const isAllYears = !yearParam || yearParam === 'all' || yearParam === '0';
    const yearNum = !isAllYears ? parseInt(yearParam, 10) : null;

    const { whereSql, params } = req.scope?.buildStudentWhere
      ? (yearNum
          ? req.scope.buildStudentWhere('s', ['s.year_of_study = ?'], [yearNum])
          : req.scope.buildStudentWhere('s'))
      : (yearNum
          ? { whereSql: 'WHERE s.year_of_study = ?', params: [yearNum] }
          : { whereSql: '', params: [] });

    // Get total student count
    const [stCountRows] = await pool.query(
      `SELECT COUNT(s.id) AS total_students FROM students s ${whereSql}`,
      params
    );
    const totalStudents = Number(stCountRows[0]?.total_students || 0);

    const [contests] = await pool.query(
      `SELECT ql.id, ql.name, ql.contest_number, ql.contest_type, ql.created_at,
              COUNT(DISTINCT qi.id) AS questions_count
       FROM question_lists ql
       LEFT JOIN question_list_items qi ON ql.id = qi.question_list_id
       WHERE coalesce(ql.scheduled_end,ql.created_at + interval '90 minutes') <= NOW()
       GROUP BY ql.id
       ORDER BY ql.created_at DESC`
    );

    const contestList = [];
    const results = await contestResults(whereSql,params);

    for (const c of contests) {
      const contestSlug = slugify(c.name);

      const checked = Array.from((results.get(c.id) || new Map()).values());
      const participants = checked.filter(r=>r.attended);
      const attended = participants.length;
      const totalSolved = participants.reduce((sum,r)=>sum+r.solves,0);
      const notAttended = checked.length - attended;
      const attendancePercentage = totalStudents > 0 ? Math.round((attended / totalStudents) * 100) : 0;
      const averageSolved = attended > 0 ? parseFloat((totalSolved / attended).toFixed(1)) : 0;

      contestList.push({
        id: String(c.id),
        contestName: c.name,
        contestNumber: c.contest_number,
        contestSlug,
        contestType: c.contest_type || 'weekly',
        contestDate: c.created_at,
        status: 'completed',
        questionsCount: parseInt(c.questions_count, 10) || 0,
        totalStudents,
        attended,
        notAttended,
        checkedCount: checked.length,
        attendancePercentage,
        averageSolved,
        isManaged: true
      });
    }

    res.json({
      success: true,
      data: {
        contests: contestList
      }
    });
  } catch (err) {
    next(err);
  }
}

/**
 * 6. GET /api/v1/analytics/contests/current
 * Prefer live, then the next contest within ten hours, then the last completed one.
 */
async function getCurrentContest(req, res, next) {
  try {
    const [[contest]] = await pool.query(`
      SELECT id,name FROM question_lists
      WHERE created_at <= NOW()+interval '10 hours'
      ORDER BY CASE
        WHEN created_at<=NOW() AND coalesce(scheduled_end,created_at+interval '90 minutes')>NOW() THEN 0
        WHEN created_at>NOW() THEN 1 ELSE 2 END,
        CASE WHEN created_at>NOW() THEN created_at END ASC, created_at DESC,id DESC LIMIT 1`);

    if (!contest) {
      return res.json({ success: true, data: null });
    }

    // Fetch details for this contest
    req.params.contestSlug = String(contest.id);
    return getContestDetail(req, res, next);
  } catch (err) {
    next(err);
  }
}

/**
 * 7. GET /api/v1/analytics/contests/:contestSlug
 */
async function getContestDetail(req, res, next) {
  try {
    const { contestSlug } = req.params;
    const yearParam = req.query.year;
    const isAllYears = !yearParam || yearParam === 'all' || yearParam === '0';
    const yearNum = !isAllYears ? parseInt(yearParam, 10) : null;

    // Find contest by slug or ID
    const [allLists] = await pool.query('SELECT * FROM question_lists');
    const contest = allLists.find(l => slugify(l.name) === contestSlug || String(l.id) === contestSlug);

    if (!contest) {
      return res.status(404).json({ success: false, error: { message: 'Contest not found' } });
    }

    // Get question items
    const [items] = await pool.query(
      `SELECT id, input_title, resolved_slug, resolved_title, difficulty 
       FROM question_list_items 
       WHERE question_list_id = ? 
       ORDER BY id ASC`,
      [contest.id]
    );

    // Get students in this year cohort
    const { whereSql, params } = req.scope?.buildStudentWhere
      ? (yearNum
          ? req.scope.buildStudentWhere('s', ['s.year_of_study = ?'], [yearNum])
          : req.scope.buildStudentWhere('s'))
      : (yearNum
          ? { whereSql: 'WHERE s.year_of_study = ?', params: [yearNum] }
          : { whereSql: '', params: [] });

    const [students] = await pool.query(
      `SELECT s.id, s.roll_number, s.name, s.leetcode_username, s.year_of_study, s.section, s.sync_status,
              COALESCE(p.full_name, u.name) AS proctor_name,
              ls.total_solved, ls.easy_solved, ls.medium_solved, ls.hard_solved, ls.ranking, ls.contest_rating,
              ls.daily_solved, ls.weekly_solved, ls.monthly_solved
       FROM students s
       LEFT JOIN proctors p ON s.proctor_id = p.id
       LEFT JOIN users u ON p.user_id = u.id
       LEFT JOIN leetcode_stats ls ON s.id = ls.student_id
       ${whereSql}
       ORDER BY ls.total_solved DESC, s.name ASC`,
      params
    );

    // Fetch all student question statuses for this contest
    const verified = (await contestResults(whereSql,params)).get(contest.id) || new Map();
    const [statuses] = await pool.query(
      `SELECT sqs.student_id, sqs.question_list_item_id, sqs.solved, sqs.solved_at 
       FROM student_question_status sqs
       JOIN question_list_items qi ON sqs.question_list_item_id = qi.id
       WHERE qi.question_list_id = ?`,
      [contest.id]
    );

    const statusMap = new Map();
    statuses.forEach(st => {
      const key = `${st.student_id}_${st.question_list_item_id}`;
      statusMap.set(key, Boolean(st.solved));
    });

    // Fetch contest ranks for this contest
    const [ranksRows] = await pool.query(
      `SELECT student_id, contest_rank FROM student_contest_ranks WHERE question_list_id = ?`,
      [contest.id]
    );

    const rankMap = new Map();
    ranksRows.forEach(r => {
      if (r.contest_rank !== null && r.contest_rank !== undefined) {
        rankMap.set(r.student_id, parseInt(r.contest_rank, 10));
      }
    });

    for (const [sid,row] of verified) if (row.contest_rank) rankMap.set(sid,row.contest_rank);
    // Ranking history supplies totals only. Never infer which questions were solved.
    const hasQuestionData = verified.size > 0 && Array.from(verified).every(([sid,row]) =>
      items.every(item=>statusMap.has(`${sid}_${item.id}`)) &&
      items.filter(item=>statusMap.get(`${sid}_${item.id}`)).length === row.solves
    );
    // Build problem summaries with solve counts
    const problemSummaries = items.map((item, idx) => {
      let solvedCount = 0;
      students.forEach(st => {
        if (statusMap.get(`${st.id}_${item.id}`)) solvedCount++;
      });

      return {
        orderNum: idx + 1,
        title: item.resolved_title || item.input_title,
        slug: item.resolved_slug || slugify(item.input_title),
        difficulty: item.difficulty || 'Medium',
        verified: true,
        solvedCount
      };
    });

    // Build student breakdown
    let totalContestSolved = 0;
    let attendedCount = 0;

    const studentRows = students.map(st => {
      let solvedCount = 0;
      let easyCount = 0;
      let mediumCount = 0;
      let hardCount = 0;
      const solvedSlugs = [];

      const exactProblems = items.map((item, idx) => {
        const isSolved = Boolean(statusMap.get(`${st.id}_${item.id}`));
        if (isSolved) {
          solvedCount++;
          solvedSlugs.push(item.resolved_slug);
          if (item.difficulty === 'Easy') easyCount++;
          else if (item.difficulty === 'Hard') hardCount++;
          else mediumCount++;
        }
        return {
          orderNum: idx + 1,
          title: item.resolved_title || item.input_title,
          slug: item.resolved_slug || slugify(item.input_title),
          difficulty: item.difficulty || 'Medium',
          solved: isSolved
        };
      });

      const result = verified.get(st.id);
      const totalsOnly = result && (result.solves !== solvedCount || !items.some(it=>statusMap.has(`${st.id}_${it.id}`)));
      solvedCount = result?.solves ?? solvedCount;
      const isAttended = result?.attended ?? false;
      if (isAttended) attendedCount++;
      totalContestSolved += solvedCount;

      const totalProblems = items.length;
      const solvePercentage = totalProblems > 0 ? Math.round((solvedCount / totalProblems) * 100) : 0;

      // Use s.section directly from database
      let section = st.section ? String(st.section).toUpperCase().trim() : 'A';
      if (!section || section === 'NULL') {
        const match = st.roll_number?.match(/[A-Z0-9]{8}([A-Z0-9])/i);
        if (match && ['A', 'B', 'C', 'D', 'E', 'F'].includes(match[1].toUpperCase())) {
          section = match[1].toUpperCase();
        } else {
          section = 'A';
        }
      }

      const cRank = rankMap.has(st.id) ? rankMap.get(st.id) : null;

      return {
        id: String(st.id),
        studentId: String(st.id),
        name: st.name,
        registerNumber: st.roll_number,
        leetcodeUsername: st.leetcode_username,
        year: st.year_of_study,
        section,
        proctorName: st.year_of_study === 4 ? null : (st.proctor_name || 'Unassigned'),
        status: !result ? 'Unavailable' : isAttended ? 'Attended' : 'Not Attended',
        rank: isAttended ? (cRank || null) : null,
        contestRank: isAttended ? cRank : null,
        contest_rank: isAttended ? cRank : null,
        globalRank: st.ranking || null,
        solvedCount,
        totalProblems,
        solvePercentage,
        easyCount,
        mediumCount,
        hardCount,
        dailySolved: st.daily_solved || 0,
        weeklySolved: st.weekly_solved || 0,
        monthlySolved: st.monthly_solved || 0,
        totalSolved: st.total_solved || 0,
        solvedSlugs,
        exactProblems: totalsOnly || !result ? [] : exactProblems
      };
    });

    studentRows.forEach(st => {
      if (st.status === 'Attended') {
        st.rank = st.contestRank || null;
      } else {
        st.rank = null;
        st.contestRank = null;
      }
    });

    // Default sort: Attended students first (by solvedCount DESC, then real contest rank ASC), followed by absent students
    studentRows.sort((a, b) => {
      if (a.status === 'Attended' && b.status !== 'Attended') return -1;
      if (a.status !== 'Attended' && b.status === 'Attended') return 1;
      if (a.status === 'Attended' && b.status === 'Attended') {
        if (b.solvedCount !== a.solvedCount) return b.solvedCount - a.solvedCount;
        if (a.rank && b.rank) return a.rank - b.rank;
        if (a.rank && !b.rank) return -1;
        if (!a.rank && b.rank) return 1;
      }
      return b.totalSolved - a.totalSolved;
    });

    const totalStudents = students.length;
    const notAttendedCount = verified.size - attendedCount;
    const attendancePercentage = totalStudents > 0 ? Math.round((attendedCount / totalStudents) * 100) : 0;
    const avgSolved = attendedCount > 0 ? parseFloat((totalContestSolved / attendedCount).toFixed(1)) : 0;

    const easyProblemsCount = items.filter(i => i.difficulty === 'Easy').length;
    const mediumProblemsCount = items.filter(i => i.difficulty === 'Medium').length;
    const hardProblemsCount = items.filter(i => i.difficulty === 'Hard').length;

    const endTime = contest.scheduled_end || new Date(+new Date(contest.created_at)+90*60000);
    const contestObj = {
      id: String(contest.id),
      contestName: contest.name,
      contestNumber: contest.contest_number,
      contestSlug: slugify(contest.name),
      contestType: contest.contest_type || 'weekly',
      startTime: contest.created_at,
      endTime,
      status: Date.now()<+new Date(contest.created_at) ? 'upcoming' : Date.now()<+new Date(endTime) ? 'active' : 'completed',
      isManaged: true
    };

    const attendeeRanks = studentRows.map(s=>s.contestRank).filter(r => typeof r === 'number' && r > 0);
    const bestContestRank = attendeeRanks.length > 0 ? Math.min(...attendeeRanks) : null;
    const avgContestRank = attendeeRanks.length > 0 ? Math.round(attendeeRanks.reduce((a, b) => a + b, 0) / attendeeRanks.length) : null;

    res.json({
      success: true,
      data: {
        contest: contestObj,
        currentContest: contestObj,
        selectedYear: isAllYears ? 'all' : yearNum,
        summary: {
          totalStudents,
          attendedCount,
          notAttendedCount,
          checkedCount: verified.size,
          hasQuestionData,
          attendancePercentage,
          totalProblems: items.length,
          totalSolved: totalContestSolved,
          avgSolved,
          bestContestRank,
          avgContestRank,
          avgEasySolved: 0,
          avgMediumSolved: 0,
          avgHardSolved: 0,
          easyProblemsCount,
          mediumProblemsCount,
          hardProblemsCount
        },
        problems: problemSummaries,
        students: studentRows
      }
    });
  } catch (err) {
    next(err);
  }
}

/**
 * 8. POST /api/v1/analytics/contests/:contestSlug/sync
 * Syncs student LeetCode profiles for a specific year (or all) and re-evaluates the contest
 */
async function syncContestYear(req, res, next) {
  try {
    const { contestSlug } = req.params;
    const yearParam = req.body?.year || req.query?.year;
    const isAllYears = !yearParam || yearParam === 'all' || yearParam === '0';
    const yearNum = !isAllYears ? parseInt(yearParam, 10) : null;

    // 1. Find contest
    const [allLists] = await pool.query('SELECT * FROM question_lists');
    const contest = allLists.find(l => slugify(l.name) === contestSlug || String(l.id) === contestSlug);
    if (!contest) {
      return res.status(404).json({ success: false, error: { message: 'Contest not found' } });
    }

    const [items] = await pool.query(
      `SELECT id, resolved_slug, resolved_title FROM question_list_items WHERE question_list_id = ? AND resolved_slug IS NOT NULL`,
      [contest.id]
    );

    // 2. Fetch ALL valid student accounts for target year
    const validAccountConditions = [
      "s.leetcode_username IS NOT NULL",
      "TRIM(s.leetcode_username) != ''",
      "s.leetcode_username NOT LIKE 'NIL%'",
      "UPPER(TRIM(s.leetcode_username)) != 'NIL'"
    ];
    const additionalParams = [];
    if (yearNum) {
      validAccountConditions.push("s.year_of_study = ?");
      additionalParams.push(yearNum);
    }

    const { whereSql, params } = req.scope?.buildStudentWhere
      ? req.scope.buildStudentWhere('s', validAccountConditions, additionalParams)
      : { whereSql: `WHERE ${validAccountConditions.join(' AND ')}`, params: additionalParams };

    const [students] = await pool.query(
      `SELECT s.id, s.leetcode_username FROM students s ${whereSql}`,
      params
    );

    if (students.length === 0) {
      return res.json({
        success: true,
        message: `No active LeetCode student accounts found for ${isAllYears ? 'All Years' : `Year ${yearNum}`}`,
        syncedCount: 0,
        totalStudents: 0
      });
    }

    // Pre-fetch existing leetcode_stats baselines in bulk
    const studentIds = students.map(st => st.id);
    const existingMap = new Map();
    for (let i = 0; i < studentIds.length; i += 500) {
      const chunkIds = studentIds.slice(i, i + 500);
      const [existingRows] = await pool.query(
        `SELECT student_id, total_solved, daily_start_total, baseline_cycle FROM leetcode_stats WHERE student_id IN (${chunkIds.map(() => '?').join(',')})`,
        chunkIds
      );
      existingRows.forEach(r => existingMap.set(r.student_id, r));
    }

    let syncedCount = 0;
    let statsBuffer = [];
    let statusBuffer = [];
    let questionStatusBuffer = [];
    let contestRankBuffer = [];
    const FLUSH_CHUNK = 50;

    async function flushBuffers() {
      if (statsBuffer.length === 0 && statusBuffer.length === 0 && questionStatusBuffer.length === 0 && contestRankBuffer.length === 0) return;

      const statsToFlush = statsBuffer;
      const statusToFlush = statusBuffer;
      const qStatusToFlush = questionStatusBuffer;
      const rankToFlush = contestRankBuffer;
      statsBuffer = [];
      statusBuffer = [];
      questionStatusBuffer = [];
      contestRankBuffer = [];

      if (statsToFlush.length > 0) {
        const placeholders = [];
        const values = [];
        for (const row of statsToFlush) {
          placeholders.push('(?, ?, ?, ?, ?, ?, ?, NOW(), ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())');
          values.push(
            row.studentId, row.easySolved, row.mediumSolved, row.hardSolved, row.totalSolved,
            row.dailyStartTotal, row.baselineCycle, row.dailySolved, row.weeklySolved, row.monthlySolved,
            row.ranking, row.contestRating, row.contestGlobalRank, row.lastFetchStatus, row.lastFetchError, row.checksumValid
          );
        }
        const sql = `
          INSERT INTO leetcode_stats 
            (student_id, easy_solved, medium_solved, hard_solved, total_solved,
             daily_start_total, baseline_cycle, baseline_updated_at,
             daily_solved, weekly_solved, monthly_solved,
             ranking, contest_rating, contest_global_rank,
             last_fetch_status, last_fetch_error, checksum_valid, updated_at)
          VALUES ${placeholders.join(', ')}
          ON CONFLICT (student_id) DO UPDATE SET
            easy_solved = EXCLUDED.easy_solved,
            medium_solved = EXCLUDED.medium_solved,
            hard_solved = EXCLUDED.hard_solved,
            total_solved = EXCLUDED.total_solved,
            daily_start_total = CASE 
                                  WHEN leetcode_stats.baseline_cycle IS DISTINCT FROM EXCLUDED.baseline_cycle OR leetcode_stats.baseline_cycle IS NULL
                                  THEN EXCLUDED.daily_start_total
                                  ELSE leetcode_stats.daily_start_total
                                END,
            baseline_cycle = EXCLUDED.baseline_cycle,
            daily_solved = EXCLUDED.daily_solved,
            weekly_solved = EXCLUDED.weekly_solved,
            monthly_solved = EXCLUDED.monthly_solved,
            ranking = EXCLUDED.ranking,
            contest_rating = EXCLUDED.contest_rating,
            contest_global_rank = EXCLUDED.contest_global_rank,
            last_fetch_status = EXCLUDED.last_fetch_status,
            last_fetch_error = EXCLUDED.last_fetch_error,
            checksum_valid = EXCLUDED.checksum_valid,
            updated_at = CURRENT_TIMESTAMP
        `;
        await pool.query(sql, values);
      }

      if (statusToFlush.length > 0) {
        const successIds = statusToFlush.filter(s => s.success).map(s => s.id);
        const failedIds = statusToFlush.filter(s => !s.success).map(s => s.id);
        if (successIds.length > 0) {
          await pool.query(
            `UPDATE students SET sync_status = 'Success', last_synced_at = NOW() WHERE id IN (${successIds.map(() => '?').join(',')})`,
            successIds
          );
        }
        if (failedIds.length > 0) {
          await pool.query(
            `UPDATE students SET sync_status = 'Failed', last_synced_at = NOW() WHERE id IN (${failedIds.map(() => '?').join(',')})`,
            failedIds
          );
        }
      }

      if (qStatusToFlush.length > 0) {
        const placeholders = [];
        const values = [];
        for (const item of qStatusToFlush) {
          placeholders.push('(?, ?, ?, ?, NOW(), ?)');
          values.push(item.studentId, item.questionListItemId, item.solved ? 1 : 0, item.solvedAt || null, item.verifiedVia || 'recent_ac_submissions');
        }
        const sql = `
          INSERT INTO student_question_status 
            (student_id, question_list_item_id, solved, solved_at, checked_at, verified_via)
          VALUES ${placeholders.join(', ')}
          ON CONFLICT (student_id, question_list_item_id) DO UPDATE SET
            solved = EXCLUDED.solved,
            solved_at = EXCLUDED.solved_at,
            checked_at = CURRENT_TIMESTAMP,
            verified_via = EXCLUDED.verified_via
        `;
        await pool.query(sql, values);
      }

      if (rankToFlush.length > 0) {
        const placeholders = [];
        const values = [];
        for (const item of rankToFlush) {
          placeholders.push('(?, ?, ?, NOW())');
          values.push(item.studentId, item.questionListId, item.contestRank);
        }
        const sql = `
          INSERT INTO student_contest_ranks
            (student_id, question_list_id, contest_rank, updated_at)
          VALUES ${placeholders.join(', ')}
          ON CONFLICT (student_id, question_list_id) DO UPDATE SET
            contest_rank = EXCLUDED.contest_rank,
            updated_at = NOW()
        `;
        await pool.query(sql, values);
      }
    }

    let nextIdx = 0;
    const CONCURRENCY = Math.min(60, students.length);

    async function worker() {
      while (nextIdx < students.length) {
        const st = students[nextIdx++];
        try {
          const statsResult = await leetcodeService.fetchUserLeetcodeStats(st.leetcode_username, true);
          if (statsResult.status === 'OK' && statsResult.data) {
            const d = statsResult.data;
            const existing = existingMap.get(st.id) || null;
            const { dailyStartTotal, baselineCycle, dailySolved } = baselineService.resolveDailyBaseline(d.total_solved, existing);

            statsBuffer.push({
              studentId: st.id,
              easySolved: d.easy_solved,
              mediumSolved: d.medium_solved,
              hardSolved: d.hard_solved,
              totalSolved: d.total_solved,
              dailyStartTotal,
              baselineCycle,
              dailySolved,
              weeklySolved: existing ? Number(existing.weekly_solved || 0) : 0,
              monthlySolved: existing ? Number(existing.monthly_solved || 0) : 0,
              ranking: d.ranking,
              contestRating: d.contest_rating,
              contestGlobalRank: d.contest_global_rank,
              lastFetchStatus: 'OK',
              lastFetchError: null,
              checksumValid: d.checksum_valid
            });
            statusBuffer.push({ id: st.id, success: true });
            syncedCount++;

            // 2-Way contest question verification (contest participation + recent ACs)
            if (items.length > 0) {
              const evalRes = leetcodeService.evaluateStudentContestProblems({
                studentId: st.id,
                username: st.leetcode_username,
                contestNumber: contest.contest_number,
                contestType: contest.contest_type,
                contestName: contest.name,
                contestItems: items,
                contestHistory: d.contest_history,
                recentAcSubmissions: d.recent_ac_submissions
              });

              if (evalRes.contestRank !== undefined && evalRes.contestRank !== null) {
                contestRankBuffer.push({
                  studentId: st.id,
                  questionListId: contest.id,
                  contestRank: evalRes.contestRank
                });
              }

              for (const er of evalRes.itemResults) {
                questionStatusBuffer.push({
                  studentId: st.id,
                  questionListItemId: er.questionListItemId,
                  solved: er.solved,
                  solvedAt: er.solvedAt,
                  verifiedVia: er.verifiedVia
                });
              }
            }
          } else {
            statusBuffer.push({ id: st.id, success: false });
          }
        } catch (err) {
          statusBuffer.push({ id: st.id, success: false });
        } finally {
          if (statsBuffer.length >= FLUSH_CHUNK || questionStatusBuffer.length >= FLUSH_CHUNK || contestRankBuffer.length >= FLUSH_CHUNK) {
            await flushBuffers();
          }
        }
      }
    }

    const workers = Array.from({ length: CONCURRENCY }, () => worker());
    await Promise.allSettled(workers);
    await flushBuffers();

    res.json({
      success: true,
      message: `Successfully synced and evaluated ${syncedCount} students for ${isAllYears ? 'All Years' : `Year ${yearNum}`}`,
      syncedCount,
      totalStudents: students.length
    });
  } catch (err) {
    next(err);
  }
}

/**
 * 9. GET /api/v1/analytics/contests/:contestSlug/export
 */
async function exportContestReport(req, res, next) {
  try {
    const { contestSlug } = req.params;
    const yearParam = req.query.year;
    const isAllYears = !yearParam || yearParam === 'all' || yearParam === '0';
    const yearNum = !isAllYears ? parseInt(yearParam, 10) : null;

    // Fetch contest data
    const [allLists] = await pool.query('SELECT * FROM question_lists');
    const contest = allLists.find(l => slugify(l.name) === contestSlug || String(l.id) === contestSlug);

    if (!contest) {
      return res.status(404).send('Contest not found');
    }

    const [items] = await pool.query(
      `SELECT id, input_title, resolved_slug, resolved_title, difficulty FROM question_list_items WHERE question_list_id = ? ORDER BY id ASC`,
      [contest.id]
    );

    const { whereSql, params } = req.scope?.buildStudentWhere
      ? (yearNum
          ? req.scope.buildStudentWhere('s', ['s.year_of_study = ?'], [yearNum])
          : req.scope.buildStudentWhere('s'))
      : (yearNum
          ? { whereSql: 'WHERE s.year_of_study = ?', params: [yearNum] }
          : { whereSql: '', params: [] });

    const [students] = await pool.query(
      `SELECT s.id, s.roll_number, s.name, s.leetcode_username, s.year_of_study,
              COALESCE(p.full_name, u.name) AS proctor_name,
              ls.ranking, ls.contest_rating, ls.contest_global_rank, ls.total_solved, ls.easy_solved, ls.medium_solved, ls.hard_solved
       FROM students s
       LEFT JOIN proctors p ON s.proctor_id = p.id
       LEFT JOIN users u ON p.user_id = u.id
       LEFT JOIN leetcode_stats ls ON s.id = ls.student_id
       ${whereSql}
       ORDER BY s.year_of_study ASC, s.roll_number ASC`,
      params
    );

    const verified = (await contestResults(whereSql,params)).get(contest.id) || new Map();
    const [statuses] = await pool.query(
      `SELECT sqs.student_id, sqs.question_list_item_id, sqs.solved FROM student_question_status sqs
       JOIN question_list_items qi ON sqs.question_list_item_id = qi.id
       WHERE qi.question_list_id = ?`,
      [contest.id]
    );

    const statusMap = new Map();
    statuses.forEach(st => statusMap.set(`${st.student_id}_${st.question_list_item_id}`, Boolean(st.solved)));

    const fmtNum = (n, defaultVal = 'N/A') => {
      if (n === null || n === undefined || n === '') return defaultVal;
      const num = Number(n);
      if (isNaN(num)) return defaultVal;
      return num.toLocaleString('en-US');
    };

    // Determine if proctor column should be shown (if any non-4th year student is present)
    // Fetch contest ranks for export
    const [ranksRows] = await pool.query(
      `SELECT student_id, contest_rank FROM student_contest_ranks WHERE question_list_id = ?`,
      [contest.id]
    );
    const exportRankMap = new Map();
    ranksRows.forEach(r => {
      if (r.contest_rank !== null && r.contest_rank !== undefined) {
        exportRankMap.set(r.student_id, parseInt(r.contest_rank, 10));
      }
    });

    const ExcelJS = require('exceljs');
    const workbook = new ExcelJS.Workbook();
    const yearNames = ['1st Year', '2nd Year', '3rd Year', '4th Year'];
    if (isAllYears) {
      yearNames.forEach((name, index) => {
        const year = index + 1;
        addYearSheet(name, year, students.filter(st => Number(st.year_of_study) === year));
      });
    } else {
      addYearSheet('Contest Report', yearNum, students);
    }

    function addYearSheet(sheetName, year, students) {
      const showProctorColumn = year !== 4;

      // Build headers list
      const headers = [
        'S.No',
        'Register No',
        'Name',
        'LeetCode ID',
        'Year'
      ];
      if (showProctorColumn) {
        headers.push('Proctor');
      }
      headers.push(
        'Contest Attended',
        'Contest Rank',
        'No of Problems Solved in Contest',
        'Contest Easy Solved',
        'Contest Medium Solved',
        'Contest Hard Solved'
      );

      // Add Q1..Q4 headers
      items.forEach((it, qIdx) => {
        const qTitle = it.resolved_title || it.input_title || `Question ${qIdx + 1}`;
        headers.push(`Q${qIdx + 1}: ${qTitle}`);
      });

      headers.push(
        'Contest Rating',
        'Global Ranking',
        'Total No of Problems Solved',
        'No of Easy',
        'No of Medium',
        'No of Hard'
      );

      let totalAttendedCount = 0;
      let totalNotAttendedCount = 0;

      const dataRows = students.map((st, idx) => {
        let solvedCount = 0;
        let contestEasySolved = 0;
        let contestMediumSolved = 0;
        let contestHardSolved = 0;

        const itemSolvedMap = {};

        items.forEach((it, qIdx) => {
          const isSolved = Boolean(statusMap.get(`${st.id}_${it.id}`));
          if (isSolved) {
            solvedCount++;
            const diff = (it.difficulty || '').toLowerCase();
            if (diff === 'easy') contestEasySolved++;
            else if (diff === 'medium') contestMediumSolved++;
            else if (diff === 'hard') contestHardSolved++;
          }
          const qTitle = it.resolved_title || it.input_title || `Question ${qIdx + 1}`;
          itemSolvedMap[`Q${qIdx + 1}: ${qTitle}`] = isSolved ? 1 : 0;
        });

        const result = verified.get(st.id);
        const unknownItems = !result || result.solves !== solvedCount || !items.some(it=>statusMap.has(`${st.id}_${it.id}`));
        if (unknownItems) for (const key of Object.keys(itemSolvedMap)) itemSolvedMap[key]='—';
        solvedCount = result?.solves ?? solvedCount;
        if (result?.attended) {
          totalAttendedCount++;
        } else if (result) {
          totalNotAttendedCount++;
        }

        const rowObj = {
          'S.No': idx + 1,
          'Register No': st.roll_number,
          'Name': st.name,
          'LeetCode ID': st.leetcode_username,
          'Year': `Year ${st.year_of_study}`,
        };

        if (showProctorColumn) {
          rowObj['Proctor'] = st.year_of_study === 4 ? 'N/A' : (st.proctor_name || 'Unassigned');
        }

        const cRank = result?.contest_rank || exportRankMap.get(st.id);
        rowObj['Contest Attended'] = !result ? 'Unavailable' : result.attended ? 'Yes' : 'No';
        rowObj['Contest Rank'] = (result?.attended && cRank) ? Number(cRank) : '-';
        rowObj['No of Problems Solved in Contest'] = result ? Number(solvedCount) : '—';
        rowObj['Contest Easy Solved'] = unknownItems ? '—' : Number(contestEasySolved);
        rowObj['Contest Medium Solved'] = unknownItems ? '—' : Number(contestMediumSolved);
        rowObj['Contest Hard Solved'] = unknownItems ? '—' : Number(contestHardSolved);

        Object.assign(rowObj, itemSolvedMap);

        rowObj['Contest Rating'] = st.contest_rating != null ? Math.round(Number(st.contest_rating)) : 0;
        rowObj['Global Ranking'] = (st.contest_global_rank || st.ranking) ? Number(st.contest_global_rank || st.ranking) : '-';
        rowObj['Total No of Problems Solved'] = Number(st.total_solved) || 0;
        rowObj['No of Easy'] = Number(st.easy_solved) || 0;
        rowObj['No of Medium'] = Number(st.medium_solved) || 0;
        rowObj['No of Hard'] = Number(st.hard_solved) || 0;

        return rowObj;
      });

      // Add the cohort worksheet
      const worksheet = workbook.addWorksheet(sheetName);

      // Add Header Row
      const headerRow = worksheet.addRow(headers);
      headerRow.height = 36;
      headerRow.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FF1F2933' } };
      headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF0F4F8' } };

      headerRow.eachCell((cell) => {
        cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          bottom: { style: 'medium', color: { argb: 'FF94A3B8' } },
          right: { style: 'thin', color: { argb: 'FFCBD5E1' } }
        };
      });

      // Add Data Rows
      dataRows.forEach((rowObj) => {
        const rowValues = headers.map(h => rowObj[h] !== undefined ? rowObj[h] : '');
        const row = worksheet.addRow(rowValues);
        row.height = 24;

        row.eachCell((cell, colNumber) => {
          const colHeader = headers[colNumber - 1] || '';

          // Base cell style
          cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
          cell.font = { name: 'Segoe UI', size: 10, color: { argb: 'FF334155' } };
          cell.border = {
            top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
            left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
            bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
            right: { style: 'thin', color: { argb: 'FFE2E8F0' } }
          };

          // Number formatting: numbers must remain pure numbers, not text
          if (typeof cell.value === 'number') {
            cell.numFmt = (colHeader === 'S.No' || /^Q\d+:/i.test(colHeader)) ? '0' : '#,##0';
          }

          // 1. Contest Attended Column: Light Green for 'Yes', Light Red for 'No'
          if (colHeader === 'Contest Attended') {
            if (cell.value === 'Yes') {
              cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } };
              cell.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FF166534' } };
            } else {
              cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
              cell.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FF991B1B' } };
            }
          }

          // 2. No of Problems Solved in Contest Column: Light Green for > 0, Light Red for 0
          else if (colHeader === 'No of Problems Solved in Contest') {
            const numVal = Number(cell.value);
            if (numVal > 0) {
              cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } };
              cell.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FF166534' } };
            } else {
              cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
              cell.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FF991B1B' } };
            }
          }

          // 3. Question Columns (Q1: ..., Q2: ..., etc.): Light Green for 1, Light Red for 0
          else if (/^Q\d+:/i.test(colHeader)) {
            if (Number(cell.value) === 1) {
              cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } };
              cell.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FF166534' } };
            } else {
              cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
              cell.font = { name: 'Segoe UI', size: 10, color: { argb: 'FF991B1B' } };
            }
          }
        });
      });

      // Enable Excel AutoFilter dropdowns across all header columns
      if (dataRows.length > 0) {
        worksheet.autoFilter = {
          from: { row: 1, column: 1 },
          to: { row: dataRows.length + 1, column: headers.length }
        };
      }

      // Add Spacer Row
      worksheet.addRow([]);

      // Add Summary Rows
      const summaryRowsData = [
        { label: 'Total No of Students', value: Number(students.length), color: 'FFE2E8F0', textColor: 'FF1E293B' },
        { label: 'No of Students Attended', value: Number(totalAttendedCount), color: 'FFDCFCE7', textColor: 'FF166534' },
        { label: 'No of Students Not Attended', value: Number(totalNotAttendedCount), color: 'FFFEE2E2', textColor: 'FF991B1B' }
      ];

      summaryRowsData.forEach((sData) => {
        const summaryValues = new Array(headers.length).fill('');
        summaryValues[1] = sData.label; // In Register No column
        summaryValues[2] = sData.value; // Value in Name column

        const sRow = worksheet.addRow(summaryValues);
        sRow.height = 26;

        const labelCell = sRow.getCell(2);
        const valCell = sRow.getCell(3);

        labelCell.value = sData.label;
        labelCell.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: sData.textColor } };
        labelCell.alignment = { horizontal: 'center', vertical: 'middle' };
        labelCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: sData.color } };
        labelCell.border = {
          top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          right: { style: 'thin', color: { argb: 'FFCBD5E1' } }
        };

        valCell.value = sData.value;
        if (typeof sData.value === 'number') {
          valCell.numFmt = '#,##0';
        }
        valCell.font = { name: 'Segoe UI', size: 11, bold: true, color: { argb: sData.textColor } };
        valCell.alignment = { horizontal: 'center', vertical: 'middle' };
        valCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: sData.color } };
        valCell.border = {
          top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          right: { style: 'thin', color: { argb: 'FFCBD5E1' } }
        };
      });

      // Adjust Column Widths
      worksheet.columns.forEach((col, idx) => {
        const headerText = headers[idx] || '';

        // If header is Q1: ..., Q2: ..., wrap & limit width to 18
        if (/^Q\d+:/i.test(headerText)) {
          col.width = 18;
        } else {
          let maxLen = headerText.length;
          dataRows.forEach(rowObj => {
            const val = rowObj[headerText];
            if (val !== null && val !== undefined) {
              const len = String(val).length;
              if (len > maxLen) maxLen = len;
            }
          });
          col.width = Math.min(Math.max(maxLen + 4, 12), 30);
        }
      });
    }

    const buffer = await workbook.xlsx.writeBuffer();

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename=Contest_Report_${contestSlug}_${isAllYears ? 'All_Years' : `Year_${yearNum}`}.xlsx`);
    res.send(buffer);
  } catch (err) {
    next(err);
  }
}

async function getStudentContestHistory(req, res, next) {
  try {
    const { studentId } = req.params;
    const { contestSlug } = req.query;

    const [stRows] = await pool.query(
      `SELECT s.id, s.roll_number, s.name, s.leetcode_username, s.year_of_study,
              COALESCE(p.full_name, u.name) AS proctor_name, u.email AS college_email,
              ls.ranking, ls.contest_rating, ls.contest_global_rank
       FROM students s
       LEFT JOIN proctors p ON s.proctor_id = p.id
       LEFT JOIN users u ON p.user_id = u.id
       LEFT JOIN leetcode_stats ls ON s.id = ls.student_id
       WHERE s.id = ? OR s.roll_number = ? LIMIT 1`,
      [studentId, studentId]
    );

    if (stRows.length === 0) {
      return res.status(404).json({ success: false, message: 'Student not found' });
    }

    const st = stRows[0];
    const realStudentId = st.id;

    // Fetch all contests
    const access = await req.scope.verifyStudentAccess(realStudentId, false);
    if (!access.allowed) return res.status(access.status).json({success:false,message:access.reason});
    const results = await contestResults('WHERE s.id = ?', [realStudentId]);
    const [allContests] = await pool.query('SELECT * FROM question_lists ORDER BY created_at DESC,id DESC');

    // Find current contest (matching contestSlug or latest)
    let currentContestObj = null;
    if (contestSlug) {
      currentContestObj = allContests.find(c => slugify(c.name) === contestSlug || String(c.id) === String(contestSlug));
    }
    if (!contestSlug && allContests.length > 0) {
      currentContestObj = allContests[0];
    }

    let currentContestData = null;
    if (currentContestObj) {
      const [items] = await pool.query(
        `SELECT id, input_title, resolved_title, resolved_slug, difficulty FROM question_list_items WHERE question_list_id = ? ORDER BY id ASC`,
        [currentContestObj.id]
      );

      const itemIds = items.map(i => i.id);
      let statuses = [];
      if (itemIds.length > 0) {
        const [stRowsRes] = await pool.query(
          `SELECT question_list_item_id, solved FROM student_question_status WHERE student_id = ? AND question_list_item_id IN (?)`,
          [realStudentId, itemIds]
        );
        statuses = stRowsRes;
      }

      const statusMap = new Map();
      statuses.forEach(s => statusMap.set(s.question_list_item_id, Boolean(s.solved)));

      let solvedCount = 0;
      let easyCount = 0;
      let mediumCount = 0;
      let hardCount = 0;

      const exactProblems = items.map((it, idx) => {
        const solved = Boolean(statusMap.get(it.id));
        if (solved) {
          solvedCount++;
          const diff = (it.difficulty || '').toLowerCase();
          if (diff === 'easy') easyCount++;
          else if (diff === 'medium') mediumCount++;
          else if (diff === 'hard') hardCount++;
        }
        return {
          orderNum: idx + 1,
          title: it.resolved_title || it.input_title || `Question ${idx + 1}`,
          slug: it.resolved_slug || '',
          difficulty: it.difficulty || 'Medium',
          solved
        };
      });

      const record = results.get(currentContestObj.id)?.get(realStudentId);
      solvedCount = record?.solves ?? solvedCount;
      const totalProblems = items.length;
      const solvePercentage = totalProblems > 0 ? Math.round((solvedCount / totalProblems) * 100) : 0;

      currentContestData = {
        contestName: currentContestObj.name,
        contestSlug: slugify(currentContestObj.name),
        contestType: currentContestObj.contest_type || 'weekly',
        contestDate: currentContestObj.created_at ? new Date(currentContestObj.created_at).toISOString() : new Date().toISOString(),
        status: !record ? 'Unavailable' : record.attended ? 'Attended' : 'Not Attended',
        rank: record?.contest_rank ?? null,
        problemsSolved: solvedCount,
        totalProblems,
        solvePercentage,
        easyCount,
        mediumCount,
        hardCount,
        rankImprovementPct: null,
        solvedDelta: null,
        exactProblems: record?.source || !record ? [] : exactProblems
      };
    }

    // History of all contests
    const history = [];
    for (const c of allContests) {
      const [cItems] = await pool.query(
        `SELECT id, difficulty FROM question_list_items WHERE question_list_id = ?`,
        [c.id]
      );
      if (cItems.length === 0) continue;

      const cItemIds = cItems.map(i => i.id);
      const [cStatuses] = await pool.query(
        `SELECT question_list_item_id, solved FROM student_question_status WHERE student_id = ? AND question_list_item_id IN (?)`,
        [realStudentId, cItemIds]
      );

      const statusMap = new Map();
      cStatuses.forEach(s => statusMap.set(s.question_list_item_id, Boolean(s.solved)));

      let solvedCount = 0;
      let easyCount = 0;
      let mediumCount = 0;
      let hardCount = 0;

      cItems.forEach(it => {
        if (statusMap.get(it.id)) {
          solvedCount++;
          const diff = (it.difficulty || '').toLowerCase();
          if (diff === 'easy') easyCount++;
          else if (diff === 'medium') mediumCount++;
          else if (diff === 'hard') hardCount++;
        }
      });

      const record = results.get(c.id)?.get(realStudentId);
      if (!record) continue;
      solvedCount = record.solves;
      history.push({
        contestName: c.name,
        contestSlug: slugify(c.name),
        contestType: c.contest_type || 'weekly',
        contestDate: c.created_at ? new Date(c.created_at).toISOString() : new Date().toISOString(),
        status: !record ? 'Unavailable' : record.attended ? 'Attended' : 'Not Attended',
        rank: record?.contest_rank ?? null,
        problemsSolved: solvedCount,
        totalProblems: cItems.length,
        easyCount,
        mediumCount,
        hardCount,
        rating: Math.round(Number(st.contest_rating) || 1500),
        ratingChange: 0,
        previousRank: null,
        rankImprovementPct: null,
        solvedDelta: null
      });
    }

    // Calculate rankImprovementPct & solvedDelta across contest history
    for (let i = 0; i < history.length; i++) {
      const curr = history[i];
      const prev = history[i + 1]; // Previous contest in time
      if (prev) {
        curr.previousRank = prev.rank;
        curr.solvedDelta = curr.problemsSolved - prev.problemsSolved;

        if (prev.problemsSolved > 0 || curr.problemsSolved > 0) {
          const prevPct = (prev.problemsSolved / (prev.totalProblems || 1)) * 100;
          const currPct = (curr.problemsSolved / (curr.totalProblems || 1)) * 100;
          curr.rankImprovementPct = parseFloat((currPct - prevPct).toFixed(1));
        } else {
          curr.rankImprovementPct = 0;
        }
      } else {
        curr.previousRank = null;
        curr.solvedDelta = null;
        curr.rankImprovementPct = null;
      }
    }

    if (currentContestData && currentContestData.status !== "Unavailable") {
      const prevContest = history.find(h => h.contestDate < currentContestData.contestDate);
      if (prevContest) {
        currentContestData.solvedDelta = currentContestData.problemsSolved - prevContest.problemsSolved;
        const prevPct = (prevContest.problemsSolved / (prevContest.totalProblems || 1)) * 100;
        const currPct = (currentContestData.problemsSolved / (currentContestData.totalProblems || 1)) * 100;
        currentContestData.rankImprovementPct = parseFloat((currPct - prevPct).toFixed(1));
      } else {
        currentContestData.solvedDelta = null;
        currentContestData.rankImprovementPct = null;
      }
    }

    res.json({
      success: true,
      data: {
        student: {
          id: String(st.id),
          name: st.name,
          registerNumber: st.roll_number,
          leetcodeUsername: st.leetcode_username,
          year: st.year_of_study,
          section: st.section || 'A',
          proctorName: st.proctor_name || 'Unassigned',
          collegeEmail: st.college_email || ''
        },
        currentContest: currentContestData,
        history
      }
    });
  } catch (err) {
    next(err);
  }
}

async function exportStudentContestReport(req, res, next) {
  try {
    const { studentId } = req.params;

    const [stRows] = await pool.query(
      `SELECT s.id, s.roll_number, s.name, s.leetcode_username, s.year_of_study,
              COALESCE(p.full_name, u.name) AS proctor_name,
              ls.ranking, ls.contest_rating, ls.contest_global_rank, ls.total_solved, ls.easy_solved, ls.medium_solved, ls.hard_solved
       FROM students s
       LEFT JOIN proctors p ON s.proctor_id = p.id
       LEFT JOIN users u ON p.user_id = u.id
       LEFT JOIN leetcode_stats ls ON s.id = ls.student_id
       WHERE s.id = ? OR s.roll_number = ? LIMIT 1`,
      [studentId, studentId]
    );

    if (stRows.length === 0) {
      return res.status(404).send('Student not found');
    }

    const st = stRows[0];
    const ExcelJS = require('exceljs');
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet(`Student Report - ${st.roll_number}`);

    worksheet.columns = [
      { header: 'Property', key: 'prop', width: 25 },
      { header: 'Value', key: 'val', width: 35 }
    ];

    const rows = [
      { prop: 'Student Name', val: st.name },
      { prop: 'Register No', val: st.roll_number },
      { prop: 'LeetCode Handle', val: st.leetcode_username },
      { prop: 'Year of Study', val: `Year ${st.year_of_study}` },
      { prop: 'Section', val: st.section || 'A' },
      { prop: 'Proctor Name', val: st.proctor_name || 'Unassigned' },
      { prop: 'Contest Global Rank', val: (st.contest_global_rank || st.ranking) ? Number(st.contest_global_rank || st.ranking) : '-' },
      { prop: 'Contest Rating', val: st.contest_rating ? Math.round(Number(st.contest_rating)) : 1500 },
      { prop: 'Total Solved', val: Number(st.total_solved) || 0 },
      { prop: 'Easy Solved', val: Number(st.easy_solved) || 0 },
      { prop: 'Medium Solved', val: Number(st.medium_solved) || 0 },
      { prop: 'Hard Solved', val: Number(st.hard_solved) || 0 }
    ];

    rows.forEach(r => {
      const addedRow = worksheet.addRow(r);
      const valCell = addedRow.getCell(2);
      if (typeof valCell.value === 'number') {
        valCell.numFmt = '#,##0';
      }
    });

    const buffer = await workbook.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename=Student_Report_${st.roll_number}.xlsx`);
    res.send(buffer);
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getUpcomingContest,
  verifyQuestion,
  matchSlug,
  createContest,
  getContests,
  getCurrentContest,
  getContestDetail,
  syncContestYear,
  exportContestReport,
  getStudentContestHistory,
  exportStudentContestReport
};

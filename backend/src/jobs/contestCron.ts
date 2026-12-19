/**
 * contestCron.ts — Automated Contest Discovery & Post-Contest Sync
 * 
 * This cron job:
 * 1. Polls LeetCode's `topTwoContests` API every 30 minutes to discover new contests
 * 2. Auto-creates contest entries in the DB when a new weekly/biweekly contest is detected
 * 3. After a contest ends (~2 hours post-start), auto-syncs student participation via
 *    the userContestRankingHistory API to populate attended/ranking/problemsSolved data
 * 4. If questions have already been added by the HOD, re-evaluates all student submissions
 * 
 * NOTE: Contest *questions* must still be manually entered by the HOD because LeetCode's
 *       contest question API is blocked by Cloudflare. However, the contest shell (name,
 *       number, date, type) is created automatically, so the HOD only needs to open the
 *       contest and type in 4 question titles once the contest starts.
 */

const cron = require('node-cron');
const axios = require('axios');
const pool = require('../config/db');
const leetcodeContestService = require('../services/leetcodeContestService');
const leetcodeService = require('../services/leetcodeService');

const LEETCODE_GQL_URL = 'https://leetcode.com/graphql';
const HEADERS = {
  'Content-Type': 'application/json',
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
  'Referer': 'https://leetcode.com/'
};

let isContestSyncRunning = false;

/**
 * Fetch the next two upcoming/active LeetCode contests via GraphQL.
 */
async function fetchTopTwoContests() {
  try {
    const res = await axios.post(
      LEETCODE_GQL_URL,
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
      { headers: HEADERS, timeout: 10000 }
    );
    return res.data?.data?.topTwoContests || [];
  } catch (err) {
    console.error('[ContestCron] Failed to fetch topTwoContests:', err.message);
    return [];
  }
}

/**
 * Ensure a contest entry exists in the database.
 * Uses the actual LeetCode contest start time as the date (not NOW()).
 * Returns { id, isNew } — isNew is true if it was just created.
 */
async function ensureContestExists(contestName: string, contestNumber: number, contestType: string, startTimeUnix?: number) {
  // Check if already exists by contest_number + contest_type
  const [existing] = await pool.query(
    `SELECT id, name FROM question_lists 
     WHERE (contest_number = ? AND contest_type = ?) OR name = ?`,
    [contestNumber, contestType, contestName]
  );

  if (existing.length > 0) {
    // Fix up any entries with null contest_number
    const row = existing[0];
    if (!row.contest_number || row.name !== contestName) {
      await pool.query(
        'UPDATE question_lists SET name = ?, contest_number = ?, contest_type = ? WHERE id = ?',
        [contestName, contestNumber, contestType, row.id]
      );
    }
    return { id: row.id, isNew: false };
  }

  // Use the actual contest start time as created_at, not NOW()
  const contestDate = startTimeUnix ? new Date(startTimeUnix * 1000) : new Date();
  const [inserted] = await pool.query(
    'INSERT INTO question_lists (name, contest_number, contest_type, created_at) VALUES (?, ?, ?, ?)',
    [contestName, contestNumber, contestType, contestDate]
  );

  console.log(`[ContestCron] ✅ Auto-created contest: "${contestName}" (ID: ${inserted.insertId}, date: ${contestDate.toISOString()})`);
  return { id: inserted.insertId, isNew: true };
}

/**
 * After a contest has ended, sync student participation data.
 * Uses userContestRankingHistory to update contest_global_rank and contest_rating.
 */
async function syncPostContestData(contestId: number, contestNumber: number, contestType: string) {
  console.log(`[ContestCron] 🔄 Starting post-contest sync for ${contestType} ${contestNumber}...`);

  try {
    // Get all valid students
    const [students] = await pool.query(
      `SELECT s.id, s.leetcode_username 
       FROM students s 
       WHERE s.leetcode_username IS NOT NULL 
         AND TRIM(s.leetcode_username) != '' 
         AND s.leetcode_username NOT LIKE 'NIL%' 
         AND UPPER(TRIM(s.leetcode_username)) != 'NIL'`
    );

    if (students.length === 0) {
      console.log('[ContestCron] No students to sync.');
      return;
    }

    // Fetch contest participation for all students in parallel worker pool
    const CONCURRENCY = Math.min(30, students.length);
    let updatedCount = 0;
    let attendedCount = 0;

    let nextIdx = 0;
    async function worker() {
      while (nextIdx < students.length) {
        const st = students[nextIdx++];
        try {
          const contestStatus = await leetcodeContestService.fetchUserContestStatus(
            st.leetcode_username,
            contestNumber,
            contestType
          );

          if (contestStatus.status === 'OK') {
            if (contestStatus.ranking) {
              await pool.query(
                `UPDATE leetcode_stats 
                 SET contest_global_rank = ?, updated_at = NOW()
                 WHERE student_id = ?`,
                [contestStatus.ranking, st.id]
              );
            }

            if (contestStatus.attended) {
              attendedCount++;
            }
            updatedCount++;
          }
        } catch (err) {}
      }
    }

    const workers = Array.from({ length: CONCURRENCY }, () => worker());
    await Promise.allSettled(workers);

    console.log(`[ContestCron] ✅ Post-contest sync complete: ${updatedCount} students checked, ${attendedCount} attended.`);

    // If questions exist for this contest, re-evaluate submissions
    const [items] = await pool.query(
      `SELECT id, resolved_slug, resolved_title 
       FROM question_list_items 
       WHERE question_list_id = ? AND resolved_slug IS NOT NULL`,
      [contestId]
    );

    if (items.length > 0) {
      console.log(`[ContestCron] 📝 Re-evaluating ${items.length} contest questions for ${students.length} students...`);
      const syncEngine = require('../services/syncEngine');
      await syncEngine.evaluateQuestionListFast(students, items);
      console.log(`[ContestCron] ✅ Question evaluation complete.`);
    } else {
      console.log(`[ContestCron] ⚠️ No questions found for this contest yet. HOD needs to add question titles.`);
    }
  } catch (err) {
    console.error(`[ContestCron] ❌ Post-contest sync error:`, err.message);
  }
}

/**
 * Main contest discovery and sync cycle.
 * Runs every 30 minutes to:
 * 1. Discover new contests and auto-create entries
 * 2. Trigger post-contest sync if a contest just ended
 */
async function runContestDiscoveryCycle() {
  if (isContestSyncRunning) {
    console.log('[ContestCron] Previous contest sync cycle still in progress, skipping.');
    return;
  }

  isContestSyncRunning = true;
  console.log(`[ContestCron] 🕐 Running contest discovery cycle at ${new Date().toISOString()}...`);

  try {
    const contests = await fetchTopTwoContests();

    if (contests.length === 0) {
      console.log('[ContestCron] No contests returned from LeetCode API.');
      return;
    }

    const now = Math.floor(Date.now() / 1000);

    for (const contest of contests) {
      const { title, titleSlug, startTime, duration } = contest;
      const endTime = startTime + duration;

      // Extract contest number and type
      const numberMatch = title.match(/\d+/);
      const contestNumber = numberMatch ? parseInt(numberMatch[0], 10) : null;
      const contestType = titleSlug.includes('biweekly') ? 'biweekly' : 'weekly';

      if (!contestNumber) {
        console.log(`[ContestCron] Skipping contest with no number: "${title}"`);
        continue;
      }

      // Only auto-create contests starting within 48 hours (avoid creating far-future ones)
      const HOURS_48 = 48 * 60 * 60;
      if (startTime - now > HOURS_48) {
        const daysUntil = ((startTime - now) / 86400).toFixed(1);
        console.log(`[ContestCron] ⏭️ Skipping "${title}" — starts in ${daysUntil} days (> 48h away).`);
        continue;
      }

      // 1. Auto-create contest entry if it doesn't exist
      const { id: contestId, isNew } = await ensureContestExists(title, contestNumber, contestType, startTime);

      if (isNew) {
        console.log(`[ContestCron] 🆕 New contest discovered: "${title}" (starts at ${new Date(startTime * 1000).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST)`);
      }

      // 2. If contest has ended (endTime + 30 min buffer for data to propagate), run post-contest sync
      const POST_CONTEST_BUFFER = 30 * 60; // 30 minutes after contest ends
      const contestEndedRecently = now > endTime + POST_CONTEST_BUFFER && now < endTime + (6 * 60 * 60); // within 6 hours of ending

      if (contestEndedRecently) {
        // Check if we've already synced this contest recently (avoid repeated syncs)
        const [syncCheck] = await pool.query(
          `SELECT COUNT(*) AS cnt FROM student_question_status sqs
           JOIN question_list_items qi ON sqs.question_list_item_id = qi.id
           WHERE qi.question_list_id = ? AND sqs.checked_at > CURRENT_TIMESTAMP - INTERVAL '2 hours'`,
          [contestId]
        );

        const recentlySynced = syncCheck[0]?.cnt > 0;

        if (!recentlySynced) {
          console.log(`[ContestCron] 🏁 Contest "${title}" ended recently. Starting post-contest sync...`);
          await syncPostContestData(contestId, contestNumber, contestType);
        } else {
          console.log(`[ContestCron] ✓ Contest "${title}" already synced recently, skipping.`);
        }
      } else if (now < startTime) {
        const hoursUntil = ((startTime - now) / 3600).toFixed(1);
        console.log(`[ContestCron] ⏳ Contest "${title}" starts in ${hoursUntil} hours.`);
      } else if (now >= startTime && now <= endTime) {
        console.log(`[ContestCron] 🔴 Contest "${title}" is currently LIVE!`);
      }
    }
  } catch (err) {
    console.error('[ContestCron] ❌ Contest discovery cycle error:', err.message);
  } finally {
    isContestSyncRunning = false;
  }
}

/**
 * Initialize the contest discovery cron scheduler.
 * - Discovery runs every 6 hours to detect new upcoming contests
 * - Post-contest sync runs at 9:30 AM IST (04:00 UTC) — right after contests end
 */
function initContestCron() {
  console.log('[ContestCron] 🚀 Initializing automated contest cron.');

  // Discovery: check for new contests every 6 hours
  cron.schedule('0 */6 * * *', () => {
    runContestDiscoveryCycle();
  });

  // Post-contest sync: 9:30 AM IST (04:00 UTC) every Sunday (weekly) and alternate Saturdays (biweekly)
  // Runs daily at 9:30 AM IST — the cycle itself checks if a contest actually ended
  console.log('[ContestCron] 📅 Post-contest sync scheduled at 9:30 AM IST daily ("0 4 * * *")');
  cron.schedule('0 4 * * *', () => {
    console.log('[ContestCron] ⏰ 9:30 AM IST — checking for recently ended contests...');
    runContestDiscoveryCycle();
  });

  // Also run discovery once on startup (5s delay for DB)
  setTimeout(() => {
    runContestDiscoveryCycle();
  }, 5000);
}

module.exports = {
  initContestCron,
  runContestDiscoveryCycle,
  ensureContestExists,
  syncPostContestData
};

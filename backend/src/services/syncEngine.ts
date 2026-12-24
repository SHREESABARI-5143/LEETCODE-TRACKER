const crypto = require('crypto');
const pool = require('../config/db');
const leetcodeService = require('./leetcodeService');
const baselineService = require('./baselineService');
const rankingSnapshotService = require('./rankingSnapshotService');

// In-memory background task registry
const tasksMap = new Map();

// Periodic cleanup of stale tasks (retain for 1 hour)
setInterval(() => {
  const now = Date.now();
  for (const [taskId, task] of tasksMap.entries()) {
    if (task.completedAt && (now - task.completedAt > 3600000)) {
      tasksMap.delete(taskId);
    }
  }
}, 300000);

// Global adaptive concurrency state tuned for fast, rate-limit-free LeetCode fetches
let currentConcurrency = 40;
const MIN_CONCURRENCY = 15;
const MAX_CONCURRENCY = 65;
let consecutiveSuccessRuns = 0;

/**
 * Flush buffered leetcode_stats rows in a single high-performance multi-row query.
 */
async function flushStatsBuffer(statsRows) {
  if (!statsRows || statsRows.length === 0) return;

  const placeholders = [];
  const values = [];

  for (const row of statsRows) {
    placeholders.push('(?, ?, ?, ?, ?, ?, ?, NOW(), ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())');
    values.push(
      row.studentId,
      row.easySolved,
      row.mediumSolved,
      row.hardSolved,
      row.totalSolved,
      row.dailyStartTotal,
      row.baselineCycle,
      row.dailySolved,
      row.weeklySolved,
      row.monthlySolved,
      row.ranking,
      row.contestRating,
      row.contestGlobalRank,
      row.lastFetchStatus,
      row.lastFetchError,
      row.checksumValid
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
      daily_solved = GREATEST(0, EXCLUDED.total_solved - CASE 
                            WHEN leetcode_stats.baseline_cycle IS DISTINCT FROM EXCLUDED.baseline_cycle OR leetcode_stats.baseline_cycle IS NULL
                            THEN EXCLUDED.daily_start_total
                            ELSE leetcode_stats.daily_start_total
                          END),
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

/**
 * Flush student sync status in bulk.
 */
async function flushStudentStatusBuffer(statusRows) {
  if (!statusRows || statusRows.length === 0) return;

  const successIds = [];
  const failedIds = [];

  for (const item of statusRows) {
    if (item.success) {
      successIds.push(item.id);
    } else {
      failedIds.push(item.id);
    }
  }

  if (successIds.length > 0) {
    await pool.query(
      `UPDATE students SET sync_status = 'Success', last_synced_at = CURRENT_TIMESTAMP WHERE id IN (${successIds.map(() => '?').join(',')})`,
      successIds
    );
  }
  if (failedIds.length > 0) {
    await pool.query(
      `UPDATE students SET sync_status = 'Failed', last_synced_at = CURRENT_TIMESTAMP WHERE id IN (${failedIds.map(() => '?').join(',')})`,
      failedIds
    );
  }
}

/**
 * Flush ranking snapshots in a single multi-row insert.
 */
async function flushSnapshotBuffer(snapshotRows) {
  if (!snapshotRows || snapshotRows.length === 0) return;

  const placeholders = [];
  const values = [];

  for (const s of snapshotRows) {
    placeholders.push('(?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)');
    values.push(
      s.studentId,
      s.snapshotDate,
      s.ranking,
      s.totalSolved,
      s.easySolved,
      s.mediumSolved,
      s.hardSolved
    );
  }

  const sql = `
    INSERT INTO ranking_snapshots 
      (student_id, snapshot_date, ranking, total_solved, easy_solved, medium_solved, hard_solved, created_at)
    VALUES ${placeholders.join(', ')}
    ON CONFLICT (student_id, snapshot_date) DO UPDATE SET
      ranking = EXCLUDED.ranking,
      total_solved = EXCLUDED.total_solved,
      easy_solved = EXCLUDED.easy_solved,
      medium_solved = EXCLUDED.medium_solved,
      hard_solved = EXCLUDED.hard_solved
  `;

  await pool.query(sql, values);
}

/**
 * Execute batch LeetCode sync using concurrency pool, persistent HTTP keepAlive,
 * rate-limit awareness, and multi-row buffered DB writes.
 */
async function executeBatchSync(students, departmentId = null, onProgress = null) {
  const total = students.length;
  if (total === 0) {
    return { total: 0, successful: 0, failed: 0, elapsedTimeMs: 0 };
  }

  const startTime = Date.now();
  let completed = 0;
  let successful = 0;
  let failed = 0;
  let rateLimitHit = false;

  // 1. Pre-fetch existing stats baselines in bulk (single DB round-trip)
  const studentIds = students.map(s => s.id);
  const existingMap = new Map();

  // Batch query existing rows in chunks of 500
  for (let i = 0; i < studentIds.length; i += 500) {
    const chunkIds = studentIds.slice(i, i + 500);
    const [existingRows] = await pool.query(
      `SELECT student_id, easy_solved, medium_solved, hard_solved, total_solved, daily_start_total, baseline_cycle, daily_solved, weekly_solved, monthly_solved, ranking, contest_rating, contest_global_rank 
       FROM leetcode_stats WHERE student_id IN (${chunkIds.map(() => '?').join(',')})`,
      chunkIds
    );
    existingRows.forEach(r => existingMap.set(r.student_id, r));
  }

  // 2. Setup DB write buffer & auto-flush
  const FLUSH_CHUNK_SIZE = 50;
  let statsBuffer = [];
  let statusBuffer = [];
  let snapshotBuffer = [];


  async function flushAllBuffers() {
    if (statsBuffer.length === 0 && statusBuffer.length === 0 && snapshotBuffer.length === 0) return;
    const statsToFlush = statsBuffer;
    const statusToFlush = statusBuffer;
    const snapToFlush = snapshotBuffer;
    statsBuffer = [];
    statusBuffer = [];
    snapshotBuffer = [];

    await flushStatsBuffer(statsToFlush);
    await flushStudentStatusBuffer(statusToFlush);
    await flushSnapshotBuffer(snapToFlush);
  }

  // 3. Concurrency worker queue
  const concurrency = currentConcurrency;
  let nextIdx = 0;

  async function worker() {
    while (nextIdx < total) {
      const idx = nextIdx++;
      const student = students[idx];
      const username = student.leetcode_username;

      try {
        const statsResult = await leetcodeService.fetchUserLeetcodeStats(username, true);

        if (statsResult.status === 'OK' && statsResult.data) {
          const d = statsResult.data;
          const existing = existingMap.get(student.id) || null;
          const { dailyStartTotal, baselineCycle, dailySolved } = baselineService.resolveDailyBaseline(d.total_solved, existing);

          statsBuffer.push({
            studentId: student.id,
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

          snapshotBuffer.push({
            studentId: student.id,
            snapshotDate: baselineCycle,
            ranking: d.ranking,
            totalSolved: d.total_solved,
            easySolved: d.easy_solved,
            mediumSolved: d.medium_solved,
            hardSolved: d.hard_solved
          });

          statusBuffer.push({ id: student.id, success: true });
          successful++;
        } else {
          if (statsResult.status === 'RateLimited') {
            rateLimitHit = true;
          }

          const existing = existingMap.get(student.id) || null;
          statsBuffer.push({
            studentId: student.id,
            easySolved: existing ? Number(existing.easy_solved || 0) : 0,
            mediumSolved: existing ? Number(existing.medium_solved || 0) : 0,
            hardSolved: existing ? Number(existing.hard_solved || 0) : 0,
            totalSolved: existing ? Number(existing.total_solved || 0) : 0,
            dailyStartTotal: existing ? Number(existing.daily_start_total || 0) : 0,
            baselineCycle: existing ? existing.baseline_cycle : null,
            dailySolved: existing ? Number(existing.daily_solved || 0) : 0,
            weeklySolved: existing ? Number(existing.weekly_solved || 0) : 0,
            monthlySolved: existing ? Number(existing.monthly_solved || 0) : 0,
            ranking: existing ? existing.ranking : null,
            contestRating: existing ? existing.contest_rating : null,
            contestGlobalRank: existing ? existing.contest_global_rank : null,
            lastFetchStatus: statsResult.status || 'ParseError',
            lastFetchError: statsResult.error || 'Failed to fetch LeetCode stats',
            checksumValid: true
          });

          statusBuffer.push({ id: student.id, success: false });
          failed++;
        }
      } catch (err) {
        statusBuffer.push({ id: student.id, success: false });
        failed++;
      } finally {
        completed++;
        onProgress?.(completed, total, successful, failed);

        // Periodic buffer flush
        if (statsBuffer.length >= FLUSH_CHUNK_SIZE) {
          await flushAllBuffers();
        }
      }
    }
  }

  // Launch parallel concurrency workers
  const workerCount = Math.min(concurrency, total);
  const workers = Array.from({ length: workerCount }, () => worker());
  const outcomes = await Promise.allSettled(workers);
  const error = outcomes.find(r => r.status === "rejected");
  if (error) throw error.reason;

  // Final flush for remaining buffered items
  await flushAllBuffers();

  // 4. Capture daily ranking snapshots aggregated for department / global
  try {
    await rankingSnapshotService.captureDailySnapshot(departmentId);
    await baselineService.recalculateRollingStats();
  } catch (snapErr: any) {
    console.warn('[SyncEngine] Daily snapshot capture notice:', snapErr.message);
  }

  // 5. Adaptive Concurrency Tuning
  if (rateLimitHit) {
    currentConcurrency = Math.max(MIN_CONCURRENCY, Math.floor(currentConcurrency * 0.7));
    consecutiveSuccessRuns = 0;
    console.warn(`[SyncEngine] Rate limit encountered. Adaptive concurrency reduced to ${currentConcurrency}`);
  } else {
    consecutiveSuccessRuns++;
    if (consecutiveSuccessRuns >= 3 && currentConcurrency < MAX_CONCURRENCY) {
      currentConcurrency = Math.min(MAX_CONCURRENCY, currentConcurrency + 5);
      console.log(`[SyncEngine] Clean runs detected. Adaptive concurrency increased to ${currentConcurrency}`);
    }
  }

  const elapsedTimeMs = Date.now() - startTime;
  console.log(`[SyncEngine] Completed batch sync of ${total} students in ${(elapsedTimeMs / 1000).toFixed(2)}s (${successful} success, ${failed} failed)`);

  return {
    total,
    successful,
    failed,
    elapsedTimeMs
  };
}

/**
 * Start a background LeetCode sync task and return taskId immediately (<0.2s).
 */
function startSyncTask({ students, departmentId = null }) {
  const taskId = crypto.randomUUID();
  const startTime = Date.now();

  const task = {
    taskId,
    status: 'processing',
    total: students.length,
    completed: 0,
    successful: 0,
    failed: 0,
    progressPercentage: 0,
    isFinished: false,
    startTime,
    completedAt: null,
    elapsedTimeMs: 0,
    error: null
  };

  tasksMap.set(require('../platform/context').current()+':'+taskId, task);

  // Execute in background
  executeBatchSync(
    students,
    departmentId,
    (completed, total, successful, failed) => {
      task.completed = completed;
      task.successful = successful;
      task.failed = failed;
      task.progressPercentage = total > 0 ? Math.round((completed / total) * 100) : 100;
      task.elapsedTimeMs = Date.now() - startTime;
    }
  ).then((res) => {
    task.status = 'completed';
    task.isFinished = true;
    task.completed = res.total;
    task.successful = res.successful;
    task.failed = res.failed;
    task.progressPercentage = 100;
    task.completedAt = Date.now();
    task.elapsedTimeMs = res.elapsedTimeMs;
  }).catch((err) => {
    task.status = 'failed';
    task.isFinished = true;
    task.error = err.message || 'Background sync failed';
    task.completedAt = Date.now();
    task.elapsedTimeMs = Date.now() - startTime;
  });

  return {
    taskId,
    total: students.length,
    status: 'processing'
  };
}

/**
 * Get current status of a background task.
 */
function getTaskStatus(taskId) {
  const task = tasksMap.get(require('../platform/context').current()+':'+taskId);
  if (!task) {
    return null;
  }
  return {
    taskId: task.taskId,
    status: task.status,
    total: task.total,
    completed: task.completed,
    successful: task.successful,
    failed: task.failed,
    progressPercentage: task.progressPercentage,
    isFinished: task.isFinished,
    elapsedTimeMs: task.isFinished ? task.elapsedTimeMs : (Date.now() - task.startTime),
    error: task.error
  };
}

/**
 * High-speed Question List Evaluation with Concurrency Pool and Batch DB Upserts.
 */
async function evaluateQuestionListFast(students, resolvedItems, onProgress = null) {
  const total = students.length;
  if (total === 0 || !resolvedItems || resolvedItems.length === 0) {
    return { evaluatedStudents: 0, totalQuestions: resolvedItems?.length || 0, elapsedTimeMs: 0 };
  }

  const startTime = Date.now();
  let completed = 0;
  let statusBuffer = [];
  const FLUSH_CHUNK = 100;

  async function flushQuestionStatusBuffer() {
    if (statusBuffer.length === 0) return;
    const toFlush = statusBuffer;
    statusBuffer = [];

    const placeholders = [];
    const values = [];

    for (const item of toFlush) {
      placeholders.push('(?, ?, ?, ?, NOW(), ?)');
      values.push(
        item.studentId,
        item.questionListItemId,
        item.solved ? 1 : 0,
        item.solvedAt,
        item.verifiedVia
      );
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

  let nextIdx = 0;
  const CONCURRENCY = Math.min(45, total);

  async function worker() {
    while (nextIdx < total) {
      const idx = nextIdx++;
      const student = students[idx];
      try {
        const statsRes = await leetcodeService.fetchUserLeetcodeStats(student.leetcode_username);
        const history = statsRes.status === 'OK' && statsRes.data ? statsRes.data.contest_history : [];
        const recentAc = statsRes.status === 'OK' && statsRes.data ? statsRes.data.recent_ac_submissions : [];

        const evalRes = leetcodeService.evaluateStudentContestProblems({
          studentId: student.id,
          username: student.leetcode_username,
          contestItems: resolvedItems,
          contestHistory: history,
          recentAcSubmissions: recentAc
        });

        for (const resItem of evalRes.itemResults) {
          statusBuffer.push({
            studentId: student.id,
            questionListItemId: resItem.questionListItemId,
            solved: resItem.solved,
            solvedAt: resItem.solvedAt,
            verifiedVia: resItem.verifiedVia
          });
        }
      } catch (err) {
        // Individual failure isolation
      } finally {
        completed++;
        onProgress?.(completed, total);

        if (statusBuffer.length >= FLUSH_CHUNK) {
          await flushQuestionStatusBuffer();
        }
      }
    }
  }

  const workers = Array.from({ length: CONCURRENCY }, () => worker());
  await Promise.allSettled(workers);
  await flushQuestionStatusBuffer();

  const elapsedTimeMs = Date.now() - startTime;
  return {
    evaluatedStudents: total,
    totalQuestions: resolvedItems.length,
    elapsedTimeMs
  };
}

module.exports = {
  startSyncTask,
  getTaskStatus,
  executeBatchSync,
  evaluateQuestionListFast
};

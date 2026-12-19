const pool = require('../config/db');

function buildLeetcodeProfileUrl(username: string | null | undefined, fallback?: string | null): string {
  const clean = (username || '').trim();
  if (!clean || clean.startsWith('NIL_')) {
    return fallback || '';
  }
  return `https://leetcode.com/u/${clean}/`;
}

interface RecordIdChangeInput {
  studentId: number;
  oldUsername: string | null | undefined;
  newUsername: string | null | undefined;
  oldProfileLink?: string | null;
  newProfileLink?: string | null;
  changedBy?: number | null;
  source?: string;
}

/**
 * Records a LeetCode account ID change in leetcode_id_history when the username actually changes.
 */
async function recordLeetcodeIdChange(dbOrConn: any, input: RecordIdChangeInput): Promise<boolean> {
  const prev = (input.oldUsername || '').trim();
  const next = (input.newUsername || '').trim();

  if (!next || prev === next) {
    return false;
  }

  const executor = dbOrConn || pool;
  const oldLink = input.oldProfileLink !== undefined
    ? (input.oldProfileLink || '')
    : buildLeetcodeProfileUrl(prev);
  const newLink = input.newProfileLink !== undefined
    ? (input.newProfileLink || '')
    : buildLeetcodeProfileUrl(next);

  await executor.query(
    `INSERT INTO leetcode_id_history
      (student_id, old_username, new_username, old_profile_link, new_profile_link, changed_by, source, changed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
    [
      input.studentId,
      prev || null,
      next,
      oldLink || null,
      newLink || null,
      input.changedBy ?? null,
      input.source || 'manual',
    ]
  );

  return true;
}

/**
 * Fetches chronological ID change logs and total change count for a student.
 */
async function getStudentIdHistory(studentId: number) {
  const [rows] = await pool.query(
    `SELECT h.id, h.old_username, h.new_username, h.old_profile_link, h.new_profile_link,
            h.source, h.changed_at, u.name AS changed_by_name, u.email AS changed_by_email
     FROM leetcode_id_history h
     LEFT JOIN users u ON h.changed_by = u.id
     WHERE h.student_id = ?
     ORDER BY h.changed_at DESC, h.id DESC`,
    [studentId]
  );

  const history = rows.map((r: any) => ({
    id: r.id,
    oldUsername: r.old_username,
    newUsername: r.new_username,
    oldProfileUrl: r.old_profile_link || buildLeetcodeProfileUrl(r.old_username),
    newProfileUrl: r.new_profile_link || buildLeetcodeProfileUrl(r.new_username),
    source: r.source || 'manual',
    changedBy: r.changed_by_name || r.changed_by_email || null,
    changedAt: r.changed_at,
  }));

  return {
    idChangeCount: history.length,
    idChangeHistory: history,
  };
}

module.exports = {
  buildLeetcodeProfileUrl,
  recordLeetcodeIdChange,
  getStudentIdHistory,
};

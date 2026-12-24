const pool = require('../config/db');
const { fetchRankingHistory } = require('./leetcodeService');

// Match the entire title. "Weekly Contest 19" is not Biweekly 19 or Weekly 197.
function identity(title) {
  const match = /^(weekly|biweekly)\s+contest\s+(\d+)$/i.exec(String(title).trim());
  if (!match) return null;
  const type = match[1].toLowerCase();
  const number = Number(match[2]);
  return { type, number, name: (type === 'weekly' ? 'Weekly' : 'Biweekly') + ' Contest ' + number };
}

async function migrate(conn) {
  await conn.query(`
    UPDATE question_lists SET name='Weekly Contest 530',contest_type='weekly'
    WHERE lower(name)='weekly contest 197' AND contest_number=530 AND contest_type='biweekly'
      AND NOT EXISTS (SELECT 1 FROM question_lists WHERE lower(name)='weekly contest 530');

    CREATE TABLE IF NOT EXISTS contest_history_totals (
      student_id INT REFERENCES students(id) ON DELETE CASCADE,
      question_list_id INT REFERENCES question_lists(id) ON DELETE CASCADE,
      username TEXT NOT NULL, attended BOOLEAN NOT NULL, solved_count INT NOT NULL,
      contest_rank INT, source TEXT NOT NULL,
      PRIMARY KEY(student_id,question_list_id)
    );
    CREATE INDEX IF NOT EXISTS history_by_contest ON contest_history_totals(question_list_id);
    CREATE TABLE IF NOT EXISTS contest_history_checks (
      student_id INT PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
      username TEXT NOT NULL, checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  // Some installations migrated from Prisma. IDs differ, so match by handle and slug.
  if(require('../platform/context').current()!==1) return;
  const [legacy] = await conn.query(`SELECT to_regclass('public."ContestResult"') IS NOT NULL
    AND to_regclass('public."Student"') IS NOT NULL AS present`);
  if (legacy[0].present) {
    await conn.query(`
      INSERT INTO contest_history_totals
      SELECT s.id,q.id,lower(s.leetcode_username),true,r."problemsSolved",NULLIF(r.rank,0),'archive'
      FROM "ContestResult" r JOIN "Student" old ON old.id=r."studentId"
      JOIN students s ON lower(s.leetcode_username)=lower(old."leetcodeUsername")
      JOIN question_lists q ON replace(lower(q.name),' ','-')=r."contestSlug"
      WHERE r."problemsSolved" IS NOT NULL AND (r."problemsSolved">0 OR r.rank>0)
      ON CONFLICT DO NOTHING`);
  }
}

// Store only totals and ranks. The history API does not identify individual questions.
async function save(students, contests) {
  const rows = [];
  for (const s of students) {
    for (const entry of s.history) {
      const key = identity(entry.contest?.title);
      const id = key && contests.get(key.name);
      if (!id || typeof entry.attended !== 'boolean' || !Number.isInteger(entry.problemsSolved)) continue;
      rows.push([s.id,id,s.leetcode_username.toLowerCase(),entry.attended || entry.problemsSolved>0,
        entry.problemsSolved,entry.ranking>0 ? entry.ranking : null]);
    }
  }
  if (rows.length) await pool.query(`
    INSERT INTO contest_history_totals AS t
    SELECT DISTINCT ON (sid,qid) sid,qid,handle,participated,solves,place,'leetcode'
    FROM jsonb_to_recordset(?::jsonb) AS data(sid int,qid int,handle text,participated boolean,solves int,place int)
    ON CONFLICT (student_id,question_list_id) DO UPDATE SET username=EXCLUDED.username,
      attended=EXCLUDED.attended, solved_count=EXCLUDED.solved_count,
      contest_rank=EXCLUDED.contest_rank,source='leetcode'
    WHERE t.username<>EXCLUDED.username OR EXCLUDED.attended OR NOT t.attended`,
    [JSON.stringify(rows.map(([sid,qid,handle,participated,solves,place])=>({sid,qid,handle,participated,solves,place})))]);
}

// One bounded pass across the roster, resumed after a sleeping instance restarts.
async function recover() {
  const [lists] = await pool.query(`SELECT q.id,q.name FROM question_lists q
    LEFT JOIN question_list_items i ON i.question_list_id=q.id
    LEFT JOIN student_question_status a ON a.question_list_item_id=i.id
    WHERE q.created_at < CURRENT_TIMESTAMP - interval '2 days'
    GROUP BY q.id
    HAVING count(distinct a.student_id) < 0.95*(SELECT count(*) FROM students)
      OR count(*) FILTER (WHERE a.solved)=0`);
  const contests = new Map(lists.map(c=>[identity(c.name)?.name,c.id]));
  if (!lists.length) return;
  const [students] = await pool.query(`SELECT s.id,s.leetcode_username FROM students s
    LEFT JOIN contest_history_checks h ON h.student_id=s.id AND h.username=lower(s.leetcode_username)
    WHERE h.student_id IS NULL AND s.leetcode_username NOT LIKE 'NIL%' ORDER BY s.id`);
  let errors = 0;
  for (let i=0; i<students.length; i+=4) {
    const batch = await Promise.all(students.slice(i,i+4).map(async s=>{
      try {
        const history = await fetchRankingHistory(s.leetcode_username);
        return {...s,history};
      } catch (e) {
        if (e.response?.status===429) throw new Error('LeetCode rate limit');
        errors++;
        return null;
      }
    }));
    const ok = batch.filter(Boolean);
    if (ok.length) {
      await save(ok,contests);
      await pool.query(`INSERT INTO contest_history_checks (student_id,username)
        VALUES ${ok.map(()=>'(?,lower(?))').join(',')}
        ON CONFLICT(student_id) DO UPDATE SET username=EXCLUDED.username, checked_at=NOW()`,
        ok.flatMap(s=>[s.id,s.leetcode_username]));
    }
    if (errors>=12 && errors>(i+4)/2) throw new Error('Ranking history temporarily unavailable');
    await new Promise(resolve=>setTimeout(resolve,400));
  }
}

module.exports = {identity,migrate,recover,save};

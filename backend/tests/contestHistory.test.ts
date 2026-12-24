const assert = require('node:assert/strict');
const pool = require('../src/config/db');
const history = require('../src/services/contestHistory');
const api = require('../src/controllers/contestController');

async function test() {
  assert.equal(process.env.NODE_ENV,'test');
  assert.equal(history.identity('weekly Contest 197').type,'weekly');
  assert.equal(history.identity('Biweekly Contest 197').type,'biweekly');
  const [[student]] = await pool.query('SELECT id,leetcode_username FROM students LIMIT 1');
  const [[q]] = await pool.query("INSERT INTO question_lists(name,contest_type,created_at) VALUES ('Weekly Contest 987654','weekly',NOW()-interval '1 day') RETURNING id");
  try {
    const slug = 'weekly-contest-987654';
    const req = {query:{year:'all',contestSlug:slug},params:{contestSlug:slug,studentId:student.id},
      scope:{verifyStudentAccess:async()=>({allowed:true})}};
    let data;
    const res = {json:r=>{data=r.data}};
    const fail = e=>{throw e};
    await api.getContests(req,res,fail);
    assert.equal(data.contests.find(c=>c.contestSlug===slug).checkedCount,0);
    await history.save([{...student,history:['Biweekly Contest 987654','Weekly Contest 987654'].map((title,i)=>({
      contest:{title},attended:true,problemsSolved:i+1,ranking:20
    }))}],new Map([['Weekly Contest 987654',q.id]]));
    await api.getContestDetail(req,res,fail);
    assert.equal(data.summary.totalSolved,2);
    assert.equal(data.summary.attendedCount,1);
    await api.getStudentContestHistory(req,res,fail);
    assert.equal(data.currentContest.problemsSolved,2);
    console.log('History checks passed');
  } finally {
    await pool.query('DELETE FROM question_lists WHERE id=?',[q.id]);
  }
}
test().then(()=>process.exit(0)).catch(e=>{console.error(e); process.exit(1)});

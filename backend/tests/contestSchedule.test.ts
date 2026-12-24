// Run against a disposable local database after the integration suite.
const assert=require('node:assert/strict');
const pool=require('../src/config/db');
const cron=require('../src/jobs/contestCron');
const api=require('../src/controllers/contestController');
const lc=require('../src/services/leetcodeService');
async function test(){
  assert.equal(process.env.NODE_ENV,'test');
  assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
  const now=Math.floor(Date.now()/1000)*1000;
  const start=now+36000000;
  const title='Weekly Contest 999991';
  const slug='weekly-contest-999991';
  const event={title,startTime:start/1000,duration:5400};
  const payload={contest:{title_slug:slug},questions:[1,2,3,3].map((difficulty,i)=>({
    title:'Test '+i,title_slug:'test-'+i,difficulty
  }))};
  let data;
  const req={params:{},query:{year:'all'}};
  const res={json:r=>{data=r.data}};
  const fail=e=>{throw e};
  const ids=[];
  try{
    assert.equal(await cron.schedule(event,now-1),undefined);
    const [id,again]=await Promise.all([cron.schedule(event,now),cron.schedule(event,now)]);
    ids.push(id);
    assert.ok(id);
    assert.equal(id,again);
    await api.getCurrentContest(req,res,fail);
    assert.equal(data.currentContest.status,'upcoming');
    assert.equal(data.currentContest.contestSlug,slug);
    assert.equal(data.problems.length,0);
    await api.getContests(req,res,fail);
    assert.ok(!data.contests.some(c=>c.contestSlug===slug));
    const bi=await cron.schedule({...event,title:'Biweekly Contest 999991'},now);
    ids.push(bi);
    assert.notEqual(bi,id);
    const [[c]]=await pool.query('SELECT * FROM question_lists WHERE id=?',[id]);
    await cron.importQuestions(c,start-1,()=>assert.fail('early import'));
    await cron.importQuestions(c,start,async()=>({data:{}}));
    assert.deepEqual(cron.questions(payload,'biweekly-contest-999991'),[]);
    const get=async()=>({data:payload});
    await Promise.all([cron.importQuestions(c,start,get),cron.importQuestions(c,start,get)]);
    await pool.query("UPDATE question_lists SET created_at=NOW()-interval '1 minute',scheduled_end=NOW()+interval '89 minutes' WHERE id=?",[id]);
    await api.getCurrentContest(req,res,fail);
    assert.equal(data.currentContest.status,'active');
    assert.deepEqual(data.problems.map(p=>p.difficulty),['Easy','Medium','Hard','Hard']);
    lc.checkStudentSolvedProblems=async (_,items)=>items.map((q,i)=>({solved:true,question_list_item_id:q.id,solved_at:new Date(start+(i?-1000:1000))}));
    await cron.sync(c,start);
    await api.getCurrentContest(req,res,fail);
    assert.equal(data.summary.totalSolved,1);
    lc.fetchRankingHistory=async()=>[{contest:{title},attended:true,ranking:7,problemsSolved:2}];
    await cron.sync(c,start+7200000);
    await pool.query("UPDATE question_lists SET scheduled_end=NOW()-interval '1 second' WHERE id=?",[id]);
    await api.getContests(req,res,fail);
    assert.equal(data.contests.find(q=>q.contestSlug===slug).averageSolved,2);
    console.log('Contest lifecycle passed');
  }finally{
    for(const id of ids) await pool.query('DELETE FROM question_lists WHERE id=?',[id]);
  }
}
test().then(()=>process.exit(0)).catch(e=>{console.error(e);process.exit(1)});

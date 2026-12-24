
const cron = require('node-cron');
const axios = require('axios');
const pool = require('../config/db');
const leetcodeService = require('../services/leetcodeService');

const LEETCODE_GQL_URL = 'https://leetcode.com/graphql';
const HEADERS = {
  'Content-Type': 'application/json',
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
  'Referer': 'https://leetcode.com/'
};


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

const history = require('../services/contestHistory');
const hour = 3600000;

async function transaction(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally { conn.release(); }
}

async function schedule(event, now) {
  const key = history.identity(event.title);
  const start = Number(event.startTime)*1000;
  const duration = Number(event.duration)*1000;
  if (!key || !Number.isFinite(start) || !(duration>0 && duration<=6*hour) ||
      start-now>10*hour || now>=start+duration+48*hour) return;
  return transaction(async conn=>{
    await conn.query('SELECT pg_advisory_xact_lock(hashtext(?))',[key.name]);
    const [[existing]] = await conn.query(
      'SELECT id FROM question_lists WHERE lower(name)=lower(?) OR (contest_number=? AND contest_type=?) LIMIT 1 FOR UPDATE',
      [key.name,key.number,key.type]);
    const times = [new Date(start),new Date(start+duration)];
    if (existing) {
      await conn.query('UPDATE question_lists SET created_at=?,scheduled_end=? WHERE id=? AND (created_at IS DISTINCT FROM ? OR scheduled_end IS DISTINCT FROM ?)',
        [...times,existing.id,...times]);
      return existing.id;
    }
    const [[row]] = await conn.query(
      'INSERT INTO question_lists (name,contest_number,contest_type,created_at,scheduled_end) VALUES (?,?,?,?,?) RETURNING id',
      [key.name,key.number,key.type,...times]);
    return row.id;
  });
}

function questions(payload,slug) {
  const list = payload?.questions;
  if (payload?.contest?.title_slug!==slug || !Array.isArray(list) || list.length!==4) return [];
  const rows = list.map(q=>({
    slug:q.title_slug,title:q.title,difficulty:['','Easy','Medium','Hard'][Number(q.difficulty)]
  }));
  if (new Set(rows.map(q=>q.slug)).size!==4 ||
      rows.some(q=>!q.title || !q.difficulty || !q.slug || !/^[a-z0-9-]+$/.test(q.slug))) return [];
  return rows;
}

async function importQuestions(c,now,request=axios.get) {
  if (now<+new Date(c.created_at) || c.manual_questions) return;
  const slug = c.contest_type+'-contest-'+c.contest_number;
  const response = await request('https://leetcode.com/contest/api/info/'+slug+'/',{headers:HEADERS,timeout:10000});
  const items = questions(response.data,slug);
  if (!items.length) return;
  await transaction(async conn=>{
    const [[row]] = await conn.query('SELECT manual_questions FROM question_lists WHERE id=? FOR UPDATE',[c.id]);
    if (!row || row.manual_questions) return;
    const [saved] = await conn.query('SELECT id FROM question_list_items WHERE question_list_id=?',[c.id]);
    if (saved.length) return;
    for (const q of items) await conn.query(
      `INSERT INTO question_list_items(question_list_id,input_title,resolved_slug,resolved_title,difficulty,resolution_status)
       VALUES (?,?,?,?,?,'Resolved')`,[c.id,q.title,q.slug,q.title,q.difficulty]);
  });
}

// Store only positive, time-bounded accepted submissions. Official history supplies final ranks.
async function sync(c,now) {
  const end = +new Date(c.scheduled_end);
  const final = now>=end+30*60000;
  const [items] = await pool.query('SELECT id,resolved_slug FROM question_list_items WHERE question_list_id=?',[c.id]);
  if (!items.length && !final) return;
  const next = final ? (now>=end+24*hour ? end+49*hour : now+6*hour) : Math.min(now+15*60000,end+30*60000);
  const [claim] = await pool.query('UPDATE question_lists SET sync_after=? WHERE id=? AND (sync_after IS NULL OR sync_after<=?) RETURNING id',
    [new Date(next),c.id,new Date(now)]);
  if (!claim.length) return;
  const [students] = await pool.query("SELECT id,leetcode_username FROM students WHERE trim(leetcode_username)<>'' AND leetcode_username NOT ILIKE 'NIL%'");
  const contests = new Map([[c.name,c.id]]);
  for (let i=0;i<students.length;i+=4) {
    const records = await Promise.all(students.slice(i,i+4).map(async s=>{
      if (final) {
        try { return {...s,history:await leetcodeService.fetchRankingHistory(s.leetcode_username)}; }
        catch(e) { if (e.response?.status===429) throw e; return null; }
      }
      const answers = await leetcodeService.checkStudentSolvedProblems(s.leetcode_username,items,null,true);
      for (const a of answers) {
        if (!a.solved || !(+a.solved_at>=+new Date(c.created_at) && +a.solved_at<end)) continue;
        await pool.query(`INSERT INTO student_question_status(student_id,question_list_item_id,solved,solved_at,verified_via)
          VALUES (?,?,TRUE,?,'recent_ac_submissions') ON CONFLICT(student_id,question_list_item_id)
          DO UPDATE SET solved=TRUE,solved_at=excluded.solved_at,checked_at=NOW()`,[s.id,a.question_list_item_id,a.solved_at]);
      }
      return null;
    }));
    if (final) await history.save(records.filter(Boolean),contests);
    await new Promise(resolve=>setTimeout(resolve,400));
  }
}

let running=false, refreshAt=0, events=[];
const retryAt=new Map();
const syncing=new Set();
async function discoverCollege() {
  if (running) return;
  running=true;
  try {
    const now=Date.now();
    if (now>=refreshAt) {
      const fresh=await fetchTopTwoContests();
      if (fresh.length) events=fresh;
      refreshAt=now+(fresh.length ? 15 : 2)*60000;
    }
    for (const event of events) await schedule(event,now);
    const [due]=await pool.query(`SELECT q.*, EXISTS(SELECT 1 FROM question_list_items WHERE question_list_id=q.id) AS populated
      FROM question_lists q WHERE created_at<=NOW() AND scheduled_end>NOW()-interval '48 hours'`);
    for (const c of due) {
      const taskKey=require("../platform/context").current()+":"+c.id;
      try {
        if (!c.populated && now>=(retryAt.get(taskKey)||0)) {
          retryAt.set(taskKey,now+(now-Number(new Date(c.created_at))<2*hour ? 55000 : 15*60000));
          try { await importQuestions(c,now); }
          catch(e) {
            if (e.response?.status===429) retryAt.set(taskKey,now+15*60000);
            console.warn('[Contest questions]',c.id,e.message);
          }
        }
        if (!syncing.has(taskKey) && (!c.sync_after || +new Date(c.sync_after)<=now)) {
          syncing.add(taskKey);
          sync(c,now).catch(e=>console.warn('[Contest results]',c.id,e.message))
            .finally(()=>syncing.delete(taskKey));
        }
      } catch(e) { console.warn('[ContestCron]',c.id,e.message); }
    }
  } catch(e) { console.warn('[ContestCron]',e.message); }
  finally { running=false; }
}

const runContestDiscoveryCycle=()=>require("../platform/context").each(discoverCollege);
function initContestCron() {
  cron.schedule('* * * * *',runContestDiscoveryCycle);
  setTimeout(runContestDiscoveryCycle,1000);
}
module.exports={initContestCron,runContestDiscoveryCycle,schedule,questions,importQuestions,sync};

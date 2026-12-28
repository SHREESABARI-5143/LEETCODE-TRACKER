// Run only on a fresh local test database named ct_test_*
const assert = require('node:assert/strict');
const crypto = require('crypto');
const url = new URL(process.env.DATABASE_URL);
assert.equal(url.hostname, '127.0.0.1');
assert.match(url.pathname, /^\/ct_test_\d+$/);
assert.equal(process.env.NODE_ENV, 'test');
Object.assign(process.env, {
  RESEND_API_KEY: 'mock',
  EMAIL_FROM: 'test@example.org',
  RAZORPAY_KEY_ID: 'rzp_test_mock',
  RAZORPAY_KEY_SECRET: 'mock',
  RAZORPAY_WEBHOOK_SECRET: 'test-webhook',
});
const db = require('../src/config/db');
const b = require('../src/platform/billing');
const axios = require('axios');
const letters = [];
axios.post = async (url, p) => {
  assert.equal(url, 'https://api.resend.com/emails');
  letters.push(p);
  return { data: {} };
};
const links = {},
  payments = {};
axios.create = () => ({
  post: async (path, data) => {
    const id = 'link' + data.reference_id;
    links[id] = {
      ...data,
      id,
      order_id: 'order' + id,
      status: 'paid',
      amount_paid: data.amount,
      short_url: 'https://rzp.io/' + id,
    };
    return { data: links[id] };
  },
  get: async (path) => ({ data: payments[path.split('/').pop()] }),
});
const server = require('../src/app').listen(0, '127.0.0.1');
async function request(path, data = null, token = '', status = 200, headers = {}) {
  const r = await fetch('http://127.0.0.1:' + server.address().port + '/api/' + path, {
    method: data ? 'POST' : 'GET',
    body: data ? JSON.stringify(data) : undefined,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, ...headers },
  });
  const body = await r.text();
  assert.equal(r.status, status, path + ' ' + r.status + ' ' + (r.ok ? '' : body.slice(0, 150)));
  return body.startsWith('{') || body.startsWith('[') ? JSON.parse(body) : body;
}
const api = (path, ...args) => request('platform/' + path, ...args);
const pass = crypto.randomUUID();
async function confirm(order, failed = false) {
  const link = links[order.url.split('/').pop()];
  const payment = {
    id: 'pay' + link.id,
    captured: true,
    status: 'captured',
    order_id: link.order_id,
    amount: link.amount,
    currency: 'INR',
  };
  payments[payment.id] = payment;
  const body = {
    event: 'payment_link.paid',
    payload: { payment_link: { entity: link }, payment: { entity: payment } },
  };
  await api('webhook', body, '', 401);
  if (failed) payments[payment.id] = { ...payment, status: 'failed' };
  const sig = crypto.createHmac('sha256', 'test-webhook').update(JSON.stringify(body)).digest('hex');
  await api('webhook', body, '', failed ? 400 : 200, { 'x-razorpay-signature': sig });
}
async function main() {
  await db.runMigrations();
  const creators = [];
  for (let i = 1; i <= 3; i++) {
    const email = 'test' + i + '@example.org';
    await db.query('INSERT INTO ct_creators(slot,email,name,password_hash) VALUES(?,?,?,?)', [
      i,
      email,
      'Creator',
      await require('bcrypt').hash(pass, 5),
    ]);
    creators.push((await request('auth/login', { email, password: pass })).accessToken);
  }
  const accounts = [];
  for (const name of ['North', 'South']) {
    const email = name.toLowerCase() + '@example.edu';
    const reg = {
      name,
      email,
      phone: '9999999999',
      address: 'Test road',
      representative: name,
      designation: 'Director',
      estimate: 300,
      plan: 'monthly',
    };
    const { code } = await api('register', reg);
    await api('register', reg, '', 409);
    const [[c]] = await db.query('SELECT * FROM ct_colleges WHERE code=?', [code]);
    assert.equal(c.start_at, null);
    const action = async (purpose) => {
      const [[m]] = await db.query('SELECT id FROM ct_mail WHERE college_id=? AND purpose=?', [
        c.id,
        purpose,
      ]);
      return api('activate', { token: b.sign({ mid: m.id }), pass });
    };
    const o = await action('verify');
    assert.ok(o.qr.startsWith('data:image/png'));
    await confirm(o, true);
    assert.equal(
      (await db.query('SELECT start_at FROM ct_colleges WHERE code=?', [code]))[0][0].start_at,
      null,
    );
    await confirm(o);
    await confirm(o);
    const [[ok]] = await db.query(
      "SELECT c.start_at=o.confirmed_at AND c.expires_at=o.confirmed_at+interval '30 days' AS valid FROM ct_colleges c JOIN ct_orders o ON c.id=o.college_id WHERE c.id=?",
      [c.id],
    );
    assert.ok(ok.valid);
    await action('setup');
    const login = () => request('auth/login', { email, password: pass, collegeCode: code });
    const session = await login();
    const token = session.accessToken;
    await api('colleges', null, token, 403);
    await api('office', { action: 'department', name: 'Computing', code: 'CS' }, token);
    await api(
      'office',
      { action: 'create', name: 'Head', email: 'head@example.org', role: 'HOD', department: 1, pass },
      token,
    );
    await api(
      'office',
      { action: 'create', name: 'Placement', email: 'jobs@example.org', role: 'PLACEMENT' },
      token,
    );
    const [[invite]] = await db.query(
      "SELECT id FROM ct_mail WHERE college_id=? AND recipient='jobs@example.org'",
      [c.id],
    );
    await api('activate', { token: b.sign({ mid: invite.id }), pass });
    const staff = async (email) =>
      (await request('auth/login', { email, password: pass, collegeCode: code })).accessToken;
    const hod = await staff('head@example.org'),
      placement = await staff('jobs@example.org');
    await api('office', null, placement, 403);
    await api(
      'office',
      {
        action: 'create',
        role: 'PROCTOR',
        department: 1,
        name: 'Faculty',
        email: 'faculty@example.edu',
        pass,
      },
      token,
    );
    const faculty = {
      name: 'Department Tutor',
      email: 'tutor@example.org',
      role: 'PROCTOR',
      password: pass,
      department_id: 999,
    };
    await request('v1/users', { ...faculty, role: 'HOD' }, hod, 400);
    const created = await request('v1/users', faculty, hod, 201);
    assert.equal(created.user.departmentId, 1);
    await staff(faculty.email);
    await request('upload/commit', { targetDeptId: 2, mapped: [] }, hod, 403);
    await request('upload/commit', { mapped: [] }, token, 403);
    await api('office', { action: 'terminate', email, reason: 'self' }, token, 403);
    await api('roster', null, token, 403);
    await api(
      'roster',
      { name, roll: '001', handle: 'test', year: 1, email: 'student@example.org', pass },
      hod,
    );
    const exportPath = 'reports/daily/export?from=2025-12-31&to=2026-01-02';
    await request(exportPath, null, token, 403);
    await request('reports/daily/export?from=2026-02-30&to=2026-03-01', null, hod, 400);
    await request('reports/daily/export?from=2026-03-01&to=2026-02-01', null, hod, 400);
    await request(exportPath + '&dept=999', null, hod, 404);
    await require('../src/platform/context').run(c.id, async () => {
      await db.query(
        "INSERT INTO daily_activity(student_id,activity_date,solved_count) VALUES(1,'2025-12-31',3),(1,'2026-01-01',0)",
      );
    });
    const download = await fetch('http://127.0.0.1:' + server.address().port + '/api/' + exportPath, {
      headers: { Authorization: 'Bearer ' + hod },
    });
    assert.equal(download.status, 200);
    const workbook = new (require('exceljs').Workbook)();
    await workbook.xlsx.load(Buffer.from(await download.arrayBuffer()));
    const sheet = workbook.getWorksheet('Daily solves');
    assert.equal(sheet.getCell('A2').value, name);
    assert.deepEqual(sheet.getRow(1).values.slice(10), ['2025-12-31', '2026-01-01', '2026-01-02']);
    assert.deepEqual(sheet.getRow(2).values.slice(8), [3, 2, 3, 0, 'N/A']);
    const student = (
      await request('auth/login', { email: 'student@example.org', password: pass, collegeCode: code })
    ).accessToken;
    await request('students', null, student, 403);
    assert.equal((await api('student', null, student)).name, name);
    await api('billing', null, student, 403);
    const fresh = await request('auth/refresh', { refreshToken: session.refreshToken });
    assert.equal(fresh.user.college.code, code);
    accounts.push({ id: c.id, name, token, login, code, hod, placement, student });
  }
  for (const token of creators) assert.equal((await api('colleges', null, token)).rows.length, 3);
  for (const a of accounts) {
    const other = accounts.find((x) => x !== a);
    const top = await api('top?college_id=' + other.id, null, a.placement);
    assert.deepEqual(
      top.rows.map((x) => x.name),
      [a.name],
    );
    assert.equal((await api('billing', null, a.token)).code, a.code);
    await request('students?college_id=' + other.id, null, a.token, 403);
    await api('top', null, a.token, 403);
    await api(
      'office',
      { action: 'terminate', email: 'student@example.org', reason: 'Left college' },
      a.token,
    );
    await api('student', null, a.student, 401);
    await api('office', { action: 'terminate', email: 'head@example.org', reason: 'Staff change' }, a.token);
    await api('roster', null, a.hod, 401);
    const admin = (await api('colleges/' + a.id + '/open', {}, creators[1])).accessToken;
    await api('roster', null, admin, 403);
  }
  for (const school of accounts) {
    const tenant = require('../src/platform/context');
    await tenant.run(school.id, async () => {
      await db.query(
        "INSERT INTO students(name,roll_number,year_of_study,department_id,leetcode_username) SELECT ?::text||i,'r'||i,2,1,'u'||i FROM generate_series(1,105)i",
        [school.name],
      );
      await db.query('INSERT INTO leetcode_stats(student_id,total_solved) SELECT id,id FROM students');
      const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      await db.query(
        "UPDATE leetcode_stats SET baseline_cycle=?, daily_start_total=total_solved-1,last_fetch_status='OK'",
        [yesterday],
      );
      const { recoverDaily } = require('../src/jobs/cronSync');
      await db.query(
        'ALTER TABLE daily_activity ADD CONSTRAINT test_failure CHECK (solved_count<>1) NOT VALID',
      );
      await assert.rejects(recoverDaily(), /test_failure/);
      assert.equal(
        (await db.query('SELECT * FROM leetcode_stats WHERE baseline_cycle=?', [yesterday]))[0].length,
        106,
      );
      assert.equal(
        (await db.query('SELECT * FROM ranking_snapshots WHERE snapshot_date=?', [yesterday]))[0].length,
        0,
      );
      await db.query('ALTER TABLE daily_activity DROP CONSTRAINT test_failure');
      await recoverDaily();
      await recoverDaily();
      assert.equal(
        (
          await db.query('SELECT * FROM daily_activity WHERE activity_date=? AND solved_count=1', [yesterday])
        )[0].length,
        106,
      );
      assert.equal(
        (await db.query('SELECT * FROM ranking_snapshots WHERE snapshot_date=?', [yesterday]))[0].length,
        106,
      );
      const repeated = await require('../src/services/inactivityAlertService').evaluate3DayInactivityAlerts();
      assert.equal(repeated.alertsGenerated, 0);
      assert.equal(repeated.skippedDeduplicated, 106);
    });
  }
  await Promise.all(
    accounts.map(async (school) => {
      const top = await api('top?year=2&dept=Computing', null, school.placement);
      assert.equal(top.rows.length, 100);
      assert.ok(top.rows.every((r, i) => r.name.startsWith(school.name) && r.score === 106 - i));
      await request(
        'v1/users',
        { role: 'SUPER_ADMIN', name: 'Unprivileged', password: pass, email: 'nobody@example.org' },
        school.token,
        403,
      );
      await request('v1/leaderboard', null, school.token, 403);
      await request('v1/reports/dashboard', null, school.token, 403);
      await request('v1/analytics/contests', null, school.token, 403);
      const report = await request('v1/reports/dashboard', null, school.placement);
      assert.equal(report.students.length, 106);
      assert.equal(report.departments[0].code, 'CS');
      await request('v1/departments', null, school.token);
    }),
  );
  const engine = require('../src/services/syncEngine');
  const batches = [];
  const original = engine.executeBatchSync;
  try {
    engine.executeBatchSync = async (rows) => {
      batches.push(rows.length);
      return { successful: rows.length, failed: 0, total: rows.length };
    };
    await require('../src/jobs/cronSync').runScheduledSync(true);
    assert.deepEqual(batches, [106, 106]);
    for (const school of accounts) {
      await require('../src/platform/context').run(school.id, () =>
        db.query('UPDATE students SET last_synced_at=NOW()'),
      );
    }
    await require('../src/jobs/cronSync').runScheduledSync(true);
    assert.deepEqual(batches, [106, 106]);
  } finally {
    engine.executeBatchSync = original;
  }
  const a = accounts[0];
  await db.query("UPDATE ct_colleges SET expires_at=NOW()-interval '1 hour' WHERE id=?", [a.id]);
  await api('office', null, a.token, 402);
  await request('students', null, a.token, 402);
  await b.lifecycle();
  const renew = await api('renew', { plan: 'annual' }, a.token);
  await confirm(renew);
  await api('office', null, a.token);
  await api('cancel', { reason: 'Requested' }, a.token);
  await api('colleges/' + a.id + '/manage', { action: 'cancel', reason: 'Approved' }, creators[0]);
  await api('office', null, a.token, 401);
  await api('office', null, (await a.login()).accessToken, 402);
  await api('office', null, accounts[1].token);
  const manage = 'colleges/' + accounts[1].id + '/manage';
  for (const action of ['suspend', 'activate', 'extend'])
    await api(manage, { action, reason: 'Test', days: 2 }, creators[2]);
  await api('office', null, accounts[1].token, 401);
  await api('office', null, (await accounts[1].login()).accessToken);
  await b.dispatch();
  await api('activity', null, (await accounts[1].login()).accessToken, 403);
  const before = await api('activity?view=sessions&role=SUPER_ADMIN', null, creators[1]);
  assert.equal(before.rows.length, 3);
  const login = before.rows.find((r) => r.actor === 'test2@example.org');
  const otherLogin = before.rows.find((r) => r.actor === 'test1@example.org');
  const acting = await api('colleges/' + accounts[1].id + '/open', {}, creators[1]);
  await request('departments', { name: 'Physics', code: 'PHY' }, acting.accessToken, 201);
  const session = await api('activity/' + login.id, null, creators[2]);
  assert.ok(
    session.rows.some(
      (r) =>
        r.action === 'Department created' &&
        r.changes.name[1] === 'Physics' &&
        r.college_id === accounts[1].id &&
        r.actor === login.actor,
    ),
  );
  assert.ok(!JSON.stringify(await api('activity/' + otherLogin.id, null, creators[2])).includes('Physics'));
  const edits = await api('activity?view=changes', null, creators[0]);
  assert.ok(edits.rows.some((r) => r.action === 'Access suspended' && r.changes.state[1] === 'suspended'));
  assert.ok(!JSON.stringify(edits).includes('password_hash') && !JSON.stringify(edits).includes(pass));
  assert.equal((await api('insights', null, creators[1])).trend.length, 30);
  assert.equal((await api('colleges/' + accounts[1].id, null, creators[2])).people.length, 1);
  assert.ok(letters.some((m) => m.subject.startsWith('Welcome') && m.text.includes('/activate#')));
  assert.ok(!letters.some((m) => m.text.includes(pass)));
  console.log(
    'PASS creators, two colleges, duplicate registration, signed payment, failed payment, replay, confirmation date, setup, student isolation, scoped API, refresh, expiry, renewal, cancellation and mocked email',
  );
}
main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });

const router = require('express').Router();
const limit = require('express-rate-limit');
const bcrypt = require('bcrypt');
const crypto = require('crypto');
const db = require('../config/db');
const tenant = require('./context');
const access = require('./access');
const b = require('./billing');
const { check, audit, mail, tx } = b;
const wrap = (fn) => async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    const data = await fn(req);
    res.json(data || { ok: true });
    if (req.method === 'POST') void b.dispatch();
  } catch (e) {
    const duplicate = e.code === '23505';
    res.status(e.http || (duplicate ? 409 : 400)).json({
      error: e.http
        ? e.message
        : duplicate
          ? 'Name, email or ID already registered.'
          : 'Unable to process this request. Check the details or request a fresh link.',
    });
  }
};
const creator = access.gate('super'),
  account = access.gate('account');
const admin = (req, res, next) => (req.user.role === 'ADMIN' ? next() : res.sendStatus(403));
const safe = (req, res, next) => {
  req.studentSafe = true;
  return access.gate('paid')(req, res, next);
};
router.use(limit({ windowMs: 60000, max: 400, standardHeaders: true, legacyHeaders: false }));
const throttle = limit({ windowMs: 60000, max: 25 });
function field(s, max = 120, min = 1) {
  check(
    typeof s === 'string' && s.trim().length >= min && s.trim().length <= max && !/[\x00-\x1f]/.test(s),
    'Invalid or missing form field',
  );
  return s.trim();
}
function email(s) {
  const e = field(s, 150).toLowerCase();
  check(/^[^\s@]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(e), 'Enter a valid institutional email');
  return e;
}
function https(s) {
  if (!s) return null;
  const u = new URL(field(s, 500));
  check(u.protocol === 'https:', 'Use an HTTPS address');
  return u.href;
}
function password(s, minimum = 14) {
  check(
    typeof s === 'string' && Array.from(s).length >= minimum && Buffer.byteLength(s) <= 72,
    `Use at least ${minimum} characters and at most 72 bytes.`,
  );
  return bcrypt.hash(s, 12);
}
router.get('/plans', (req, res) => res.json({ plans: b.plans, ready: b.configured() }));
async function register(req) {
  const d = req.body;
  const e = email(d.email);
  const [reserved] = await db.query('SELECT slot FROM public.ct_creators WHERE email=?', [e]);
  check(!reserved.length, 'Choose an official college email');
  check(!/@(gmail|yahoo|hotmail|outlook|protonmail|icloud)\./.test(e), 'Use the official college domain.');
  check(
    /^\+?[0-9 -]{8,20}$/.test(d.phone) &&
      Number.isInteger(+d.estimate) &&
      +d.estimate > 0 &&
      +d.estimate <= 10000000,
    'Check the phone number and student count.',
  );
  const code = 'C' + crypto.randomBytes(5).toString('hex').toUpperCase();
  return tx(async (q) => {
    const [[c]] = await q.query(
      `INSERT INTO public.ct_colleges(code,name,email,phone,address,website,representative,designation,estimate,plan)
      VALUES (?,?,?,?,?,?,?,?,?,?) RETURNING *`,
      [
        code,
        field(d.name),
        e,
        field(d.phone, 20),
        field(d.address, 500),
        https(d.website),
        field(d.representative),
        field(d.designation),
        +d.estimate,
        field(d.plan),
      ],
    );
    const o = await b.order(q, c, d.plan);
    await audit(q, c.id, req.actor || 'Registration', 'Registration received');
    await mail(
      q,
      c,
      'Verify your CodeTrack registration',
      'Confirm your official mailbox to continue to Razorpay test checkout. Order ' + o.id,
      'register:' + c.id,
      'verify',
    );
    return { code, order: o.id, ready: b.configured() };
  });
}
router.post('/register', throttle, wrap(register));
router.post('/create', creator, wrap(register));
router.post(
  '/activate',
  throttle,
  wrap(async (req) => {
    const { token, pass } = req.body;
    if (/^creator\./.test(token)) {
      const hash = crypto.createHash('sha256').update(token).digest('hex');
      const [[u]] = await db.query(
        'UPDATE public.ct_creators SET password_hash=?,setup_hash=NULL,version=version+1 WHERE setup_hash=? AND until_at>NOW() RETURNING email',
        [await password(pass, 6), hash],
      );
      check(u, 'Invalid or expired creator link');
      await audit(db, null, u.email, 'Creator password set');
      return { login: true };
    }
    const { mid } = b.decode(token);
    const result = await tx(async (q) => {
      const [[m]] = await q.query('SELECT * FROM public.ct_mail WHERE id=? AND used_at IS NULL FOR UPDATE', [
        mid,
      ]);
      check(m, 'Link expired or already used');
      const [[c]] = await q.query(
        "SELECT * FROM public.ct_colleges WHERE id=? AND state<>'archived' FOR UPDATE",
        [m.college_id],
      );
      check(c, 'College unavailable');
      if (m.purpose === 'verify') {
        check(c.email === m.recipient && c.state === 'pending', 'Registration unavailable');
        await q.query('UPDATE public.ct_colleges SET verified=true WHERE id=?', [c.id]);
        return { ...c, verified: true };
      }
      check(m.purpose === 'setup', 'Invalid invitation');
      const [[u]] = await q.query(
        'UPDATE ' +
          tenant.schema(c.id) +
          ".users SET password_hash=?,is_active=true,session_version=session_version+1 WHERE email=? AND role IN ('ADMIN','HOD','PLACEMENT','PROCTOR') AND NOT is_active AND password_hash='!' RETURNING id",
        [await password(pass), m.recipient],
      );
      check(u, 'Account unavailable');
      await q.query(
        "UPDATE public.ct_mail SET used_at=NOW() WHERE recipient=? AND college_id=? AND purpose='setup' AND used_at IS NULL",
        [m.recipient, c.id],
      );
      await audit(q, c.id, m.recipient, 'Account password set');
      return { login: true, code: c.code };
    });
    if (result.login) return result;
    const o = await tx((q) => b.order(q, result, result.plan));
    return b.checkout(result, o);
  }),
);
async function details(c) {
  const [orders] = await db.query(
    'SELECT * FROM public.ct_orders WHERE college_id=? ORDER BY created_at DESC',
    [c.id],
  );
  const [events] = await db.query(
    'SELECT action,reason,created_at FROM public.ct_events WHERE college_id=? ORDER BY id DESC LIMIT 40',
    [c.id],
  );
  return { ...c, status: access.status(c), orders, events };
}
router.get(
  '/billing',
  account,
  admin,
  wrap((req) => details(req.college)),
);
router.get(
  '/session',
  account,
  wrap((req) => ({
    name: req.college.name,
    code: req.college.code,
    logo: req.college.logo,
    status: access.status(req.college),
    allowed: access.allowed(req.college),
  })),
);
router.post(
  '/renew',
  account,
  admin,
  wrap(async (req) => {
    const c = req.college;
    check(
      !c.legacy && ['enabled', 'cancelled'].includes(c.state) && b.configured(),
      'Renewal is unavailable. Contact support.',
    );
    const o = await tx((q) => b.order(q, c, req.body.plan));
    return b.checkout(c, o);
  }),
);
router.post(
  '/cancel',
  account,
  admin,
  wrap(async (req) => {
    const reason = field(req.body.reason, 500);
    await tx(async (q) => {
      check(req.college.state === 'enabled', 'Subscription already stopped');
      await q.query("UPDATE public.ct_colleges SET cancel_request=? WHERE id=? AND state='enabled'", [
        reason,
        req.college.id,
      ]);
      await audit(q, req.college.id, req.actor, 'Cancellation requested', reason);
    });
  }),
);
router.get(
  '/colleges',
  creator,
  wrap(async () => {
    const [rows] =
      await db.query(`SELECT c.*,(SELECT coalesce(sum(amount),0) FROM public.ct_orders WHERE college_id=c.id AND status='paid') AS revenue,
    (SELECT amount FROM public.ct_orders WHERE college_id=c.id AND status='pending') AS pending FROM public.ct_colleges c ORDER BY c.id DESC`);
    for (const c of rows) {
      c.status = access.status(c);
      if (!c.legacy && !c.start_at) continue;
      const s = tenant.schema(c.id);
      const [[usage]] = await db.query(`SELECT (SELECT count(*)::int FROM ${s}.students) AS students,
      (SELECT count(*)::int FROM ${s}.users u WHERE role<>'STUDENT' AND is_active AND NOT EXISTS (SELECT 1 FROM public.ct_creators k WHERE k.email=lower(u.email))) AS staff,
      (SELECT string_agg(email,', ') FROM ${s}.users u WHERE role='ADMIN' AND is_active AND NOT EXISTS (SELECT 1 FROM public.ct_creators k WHERE k.email=lower(u.email))) AS admins,
      (SELECT count(*)::int FROM ${s}.students WHERE active) AS enrolled,
      (SELECT count(*)::int FROM ${s}.departments) AS departments,
      (SELECT json_agg(x) FROM (SELECT year_of_study AS year,count(*)::int AS total FROM ${s}.students GROUP BY 1) x) AS years,
      (SELECT count(*)::int FROM ${s}.students WHERE last_synced_at>NOW()-interval '7 days') AS synced`);
      Object.assign(c, usage);
    }
    const [[queue]] = await db.query('SELECT count(*) AS pending FROM public.ct_mail WHERE sent_at IS NULL');
    return { rows, queue, ready: b.configured() };
  }),
);
async function byId(req) {
  const [[c]] = await db.query('SELECT * FROM public.ct_colleges WHERE id=?', [+req.params.id]);
  check(c, 'Unknown college', 404);
  return c;
}
router.get(
  '/colleges/:id',
  creator,
  wrap(async (req) => {
    const c = await byId(req);
    const info = await details(c);
    if (c.legacy || c.start_at) {
      const s = tenant.schema(c.id);
      [info.people] = await db.query(
        `SELECT u.name,u.email,u.is_active,u.last_login_at FROM ${s}.users u WHERE role='ADMIN' AND NOT EXISTS (SELECT 1 FROM public.ct_creators k WHERE k.email=lower(u.email)) ORDER BY is_active DESC,name`,
      );
      [info.units] = await db.query(
        `SELECT d.name,d.code,count(s.id)::int AS students FROM ${s}.departments d LEFT JOIN ${s}.students s ON d.id=s.department_id GROUP BY d.id ORDER BY 3 DESC`,
      );
    }
    return info;
  }),
);
router.post(
  '/colleges/:id/open',
  creator,
  wrap(async (req) => {
    const c = await byId(req);
    check(access.allowed(c), 'Reactivate before opening this workspace');
    const [[u]] = await db.query(
      'SELECT * FROM ' + tenant.schema(c.id) + ".users WHERE role='ADMIN' AND is_active ORDER BY id LIMIT 1",
    );
    check(u, 'An administrator must first complete setup.');
    await audit(db, c.id, req.actor, 'College dashboard opened', '', 'action', u.name);
    const [[r]] = await db.query('SELECT version FROM public.ct_creators WHERE slot=?', [req.user.id]);
    return access.issue(u, c, { id: req.user.id, ver: r.version }, req.loginId);
  }),
);
router.post(
  '/colleges/:id/manage',
  creator,
  wrap((req) =>
    tx(async (q) => {
      const [[c]] = await q.query('SELECT * FROM public.ct_colleges WHERE id=? FOR UPDATE', [+req.params.id]);
      check(c, 'Unknown college');
      const { action, reason, days } = req.body;
      const note = field(reason, 500);
      if (action === 'edit') {
        const d = req.body;
        await q.query(
          'UPDATE public.ct_colleges SET name=?,phone=?,address=?,website=?,logo=?,representative=?,designation=? WHERE id=?',
          [
            field(d.name),
            field(d.phone, 20),
            field(d.address, 500),
            https(d.website),
            https(d.logo),
            field(d.representative),
            field(d.designation),
            c.id,
          ],
        );
      } else if (action === 'resend' && c.state === 'pending') {
        await mail(
          q,
          c,
          'Verify your CodeTrack registration',
          'Confirm your email to continue.',
          'verify:' + crypto.randomUUID(),
          'verify',
        );
      } else if (action === 'invite') {
        check(c.state === 'enabled' && access.allowed(c), 'Activate this college first');
        const e = email(req.body.email);
        const [[u]] = await q.query(
          `INSERT INTO ${tenant.schema(c.id)}.users AS u(name,email,role,is_active,password_hash)
      VALUES (?,?,'ADMIN',false,'!') ON CONFLICT(email) DO UPDATE SET email=excluded.email WHERE u.role='ADMIN' AND NOT u.is_active AND u.password_hash='!' RETURNING id`,
          [field(req.body.name), e],
        );
        check(u, 'Account already exists');
        await mail(
          q,
          c,
          'Your college administrator invitation',
          'Set up your CodeTrack account for ' + e,
          'invite:' + crypto.randomUUID(),
          'setup',
          e,
        );
      } else if (action === 'extend') {
        check(
          c.start_at && c.state === 'enabled' && Number.isInteger(+days) && +days >= 1 && +days <= 365,
          'Choose 1–365 days on an enabled paid plan.',
        );
        await q.query(
          'UPDATE public.ct_colleges SET expires_at=greatest(expires_at,NOW())+make_interval(days=>?::int) WHERE id=?',
          [+days, c.id],
        );
      } else {
        const state = { cancel: 'cancelled', suspend: 'suspended', activate: 'enabled', archive: 'archived' }[
          action
        ];
        check(typeof state === 'string' && c.state !== 'archived', 'Invalid action');
        if (action !== 'archive') check(c.legacy || c.start_at, 'Payment verification required');
        if (action === 'activate')
          check(c.state === 'suspended' || c.state === 'cancelled', 'Already enabled');
        check(!c.legacy || action !== 'archive', 'The original workspace cannot be archived.');

        const [pending] = await q.query(
          "SELECT id FROM public.ct_orders WHERE college_id=? AND status='pending' AND link_id IS NOT NULL",
          [c.id],
        );
        check(
          !pending.length || action === 'suspend' || action === 'cancel',
          'Resolve the open Razorpay payment link before changing access.',
        );
        if (!pending.length)
          await q.query("UPDATE public.ct_orders SET status='void' WHERE college_id=? AND status='pending'", [
            c.id,
          ]);
        await q.query(
          'UPDATE public.ct_colleges SET state=?,version=version+1,cancel_request=NULL WHERE id=?',
          [state, c.id],
        );
        if (action === 'cancel')
          await mail(q, c, 'CodeTrack subscription cancelled', note, 'cancel:' + crypto.randomUUID());
      }
      const [[after]] = await q.query('SELECT * FROM public.ct_colleges WHERE id=?', [c.id]);
      const changes = {};
      for (const key of [
        'name',
        'address',
        'phone',
        'website',
        'logo',
        'representative',
        'designation',
        'expires_at',
        'state',
        'cancel_request',
      ]) {
        if (String(c[key]) !== String(after[key])) changes[key] = [c[key], after[key]];
      }
      const labels = {
        activate: 'Access restored',
        cancel: 'Subscription cancelled',
        archive: 'Institution archived',
        edit: 'Institution details edited',
        invite: 'Administrator invited',
        resend: 'Verification requested',
        extend: 'Subscription extended',
        suspend: 'Access suspended',
      };
      await audit(
        q,
        c.id,
        req.actor,
        labels[action],
        action === 'extend' ? days + ' days · ' + note : note,
        Object.keys(changes).length ? 'change' : 'action',
        action === 'invite' ? req.body.email : c.code,
        changes,
      );
    }),
  ),
);
async function rankings(req) {
  const dept = ['HOD', 'PROCTOR'].includes(req.user.role) ? req.user.department_id || -1 : 0;
  const [rows] = await db.query(
    `SELECT s.id,s.name,s.roll_number,s.year_of_study,d.name AS department,coalesce(l.total_solved,0) AS score,
    l.easy_solved,l.medium_solved,l.hard_solved,l.ranking,l.contest_rating FROM students s LEFT JOIN departments d ON d.id=s.department_id
    LEFT JOIN leetcode_stats l ON l.student_id=s.id WHERE s.active AND (?::int=0 OR s.department_id=?) AND (?::text='' OR d.name=?) AND (?::int=0 OR s.year_of_study=?)
    ORDER BY score DESC,l.ranking ASC NULLS LAST,s.roll_number ASC LIMIT 100`,
    [
      dept,
      dept,
      req.query.dept || '',
      req.query.dept || '',
      Number(req.query.year) || 0,
      Number(req.query.year) || 0,
    ],
  );
  const [depts] = await db.query('SELECT name FROM departments WHERE (?::int=0 OR id=?) ORDER BY name', [
    dept,
    dept,
  ]);
  return { rows, depts };
}
const hod = (req, res, next) =>
  req.user.role === 'HOD' && req.user.department_id ? next() : res.sendStatus(403);
const localAccount = 'NOT EXISTS (SELECT 1 FROM public.ct_creators k WHERE k.email=lower(u.email))';
router.get(
  '/office',
  safe,
  admin,
  wrap(async (req) => {
    const [departments] = await db.query('SELECT id,name,code FROM departments ORDER BY name');
    const [people] =
      await db.query(`SELECT u.id,u.email,u.name,u.role,u.department_id,u.is_active,u.last_login_at,
 u.password_hash='!' AS pending,d.name AS department FROM users u LEFT JOIN departments d ON d.id=u.department_id
 WHERE u.role IN ('HOD','PLACEMENT','ADMIN','PROCTOR') AND ${localAccount} ORDER BY u.name`);
    return {
      departments,
      people,
      self: req.user.id,
      mailReady: !!(process.env.RESEND_API_KEY && process.env.EMAIL_FROM),
    };
  }),
);
router.post(
  '/office',
  safe,
  admin,
  limit({ windowMs: 60000, max: 30, keyGenerator: (req) => String(req.college.id) + ':' + req.user.id, message: {error:'Please wait one minute before making more account changes.'} }),
  wrap((req) =>
    tx(async (q) => {
      const d = req.body,
        c = req.college;
      if (d.action === 'department') {
        await q.query('INSERT INTO departments(name,code) VALUES(?,?)', [
          field(d.name, 100),
          field(d.code, 10).toUpperCase(),
        ]);
        return;
      }
      const address = email(d.email);
      const [[reserved]] = await q.query('SELECT 1 FROM public.ct_creators WHERE email=?', [address]);
      check(!reserved, 'Protected account', 403);
      const dept = async () => {
        const [[unit]] = await q.query('SELECT id FROM departments WHERE id=?', [+d.department]);
        check(unit, 'Choose an existing department');
        return unit.id;
      };
      if (d.action === 'create') {
        check(['HOD', 'PLACEMENT', 'PROCTOR'].includes(d.role), 'Choose a staff role');
        const invited = !d.pass;
        await q.query(
          'INSERT INTO users(name,email,role,department_id,password_hash,is_active) VALUES(?,?,?,?,?,?)',
          [
            field(d.name, 100),
            address,
            d.role,
            d.role !== 'PLACEMENT' ? await dept() : null,
            invited ? '!' : await password(d.pass),
            !invited,
          ],
        );
        if (d.role === 'PROCTOR') {
          await q.query(
            `INSERT INTO proctors(user_id,full_name,normalized_name,department)
            SELECT u.id,u.name,?,d.code FROM users u JOIN departments d ON u.department_id=d.id WHERE u.email=?`,
            [require('../utils/nameNormalizer').normalizeProctorName(d.name.trim()), address],
          );
        }
        if (!invited) return;
      } else {
        const [[u]] = await q.query(
          `SELECT id,role,is_active,password_hash='!' AS pending FROM users u WHERE lower(u.email)=? AND ${localAccount} FOR UPDATE`,
          [address],
        );
        check(u, 'No matching college account', 404);
        check(u.id !== req.user.id, 'You cannot change your own access', 403);
        if (d.action === 'terminate') {
          const reason = field(d.reason, 300);
          check(u.is_active || u.pending, 'Access already terminated');
          await q.query(
            "UPDATE users SET is_active=false,session_version=session_version+1,password_hash='!disabled' WHERE id=?",
            [u.id],
          );
          await q.query(
            "UPDATE public.ct_mail SET used_at=NOW() WHERE recipient=? AND college_id=? AND purpose='setup' AND used_at IS NULL",
            [address, c.id],
          );
          if (u.role === 'PROCTOR')
            await q.query('UPDATE proctors SET is_active=false WHERE user_id=?', [u.id]);
          await audit(q, c.id, req.actor, 'Access terminated', reason, 'change', u.role + ' #' + u.id);
          return;
        }
        if (d.action === 'assign') {
          check(u.role === 'HOD' && (u.is_active || u.pending), 'Select an active or invited HOD');
          await q.query('UPDATE users SET department_id=?,session_version=session_version+1 WHERE id=?', [
            await dept(),
            u.id,
          ]);
          return;
        }
        check(
          d.action === 'resend' && u.pending && ['HOD', 'PLACEMENT', 'PROCTOR'].includes(u.role),
          'No pending invitation',
        );
        await q.query(
          "UPDATE public.ct_mail SET used_at=NOW() WHERE recipient=? AND college_id=? AND purpose='setup' AND used_at IS NULL",
          [address, c.id],
        );
      }
      await mail(
        q,
        c,
        'CodeTrack staff invitation',
        'Set your password to join your college workspace.',
        'staff:' + crypto.randomUUID(),
        'setup',
        address,
      );
      await audit(q, c.id, req.actor, 'Staff invitation queued', '', 'action', address);
    }),
  ),
);

router.get(
  '/top',
  safe,
  (req, res, next) => (req.user.role === 'ADMIN' ? res.sendStatus(403) : next()),
  wrap(rankings),
);
router.get(
  '/colleges/:id/top',
  creator,
  wrap(async (req) => {
    const c = await byId(req);
    check(c.legacy || c.start_at, 'No workspace yet');
    return tenant.run(c.id, () => rankings(req));
  }),
);
router.get(
  '/roster',
  account,
  hod,
  wrap(async (req) => {
    check(access.allowed(req.college), 'Subscription required', 402);
    const [rows] = await db.query(
      'SELECT s.id,s.name,s.roll_number,s.active,s.year_of_study,u.email FROM students s LEFT JOIN users u ON s.id=u.student_id WHERE s.department_id=? ORDER BY s.roll_number',
      [req.user.department_id],
    );
    const [depts] = await db.query('SELECT id,name FROM departments WHERE id=?', [req.user.department_id]);
    return { rows, depts };
  }),
);
router.post(
  '/roster',
  safe,
  hod,
  wrap((req) =>
    tx(async (q) => {
      const d = req.body;
      let id = +d.id;
      if (!id) {
        check(
          [1, 2, 3, 4].includes(+d.year) && /^[A-Za-z0-9_-]{1,100}$/.test(d.handle),
          'Check year and LeetCode ID',
        );
        const [[st]] = await q.query(
          'INSERT INTO students(name,roll_number,year_of_study,department_id,leetcode_username) VALUES(?,?,?,?,?) RETURNING id',
          [field(d.name), field(d.roll, 30), +d.year, req.user.department_id, field(d.handle)],
        );
        id = st.id;
      }
      const [[st]] = await q.query(
        'UPDATE students SET active=? WHERE id=? AND department_id=? RETURNING name',
        [d.active !== false, id, req.user.department_id],
      );
      check(st, 'Unknown student');
      if (d.email)
        await q.query(
          "INSERT INTO users(name,email,password_hash,role,student_id) VALUES(?,?,?,'STUDENT',?)",
          [st.name, email(d.email), await password(d.pass), id],
        );
      if (d.active === false)
        await q.query('UPDATE users SET session_version=session_version+1 WHERE student_id=?', [id]);
      await audit(q, req.college.id, req.actor, 'Student account updated', String(id));
    }),
  ),
);
router.get(
  '/student',
  safe,
  wrap(async (req) => {
    check(req.user.role === 'STUDENT', 'Student login required', 403);
    const [[row]] = await db.query(
      'SELECT s.name,s.roll_number,s.leetcode_username,s.year_of_study,d.name department,l.* FROM students s LEFT JOIN departments d ON d.id=s.department_id LEFT JOIN leetcode_stats l ON l.student_id=s.id WHERE s.id=?',
      [req.user.student_id],
    );
    return row;
  }),
);
const eventColumns = `e.id,e.kind,e.action,e.actor,e.actor_name,e.actor_role,e.created_at,e.login_id,e.reason,e.changes,e.target,e.college_id,c.name AS institution,c.code`;
router.get(
  '/activity',
  creator,
  wrap(async (req) => {
    const where = [],
      args = [];
    const { q, college, role, days, view } = req.query;
    if (view === 'sessions') where.push("e.kind='login'");
    if (view === 'changes') where.push("e.kind='change'");
    if (q) {
      where.push("concat_ws(' ',e.actor,e.actor_name,e.action,e.target,c.name,c.code) ILIKE ?");
      args.push('%' + String(q).slice(0, 120) + '%');
    }
    if (college) {
      where.push(
        '(e.college_id=? OR EXISTS(SELECT 1 FROM public.ct_events a WHERE a.login_id=e.id AND a.college_id=?))',
      );
      args.push(+college, +college);
    }
    if (role) {
      where.push('e.actor_role=?');
      args.push(role);
    }
    if ([1, 7, 30, 90].includes(+days)) {
      where.push('e.created_at>=NOW()-make_interval(days=>?::int)');
      args.push(+days);
    }
    const offset = Math.max(0, parseInt(req.query.offset) || 0);
    const [rows] = await db.query(
      `SELECT ${eventColumns}, count(*) OVER()::int AS total,
   (SELECT count(*)::int FROM public.ct_events a WHERE a.login_id=e.id AND a.kind='change') AS edits,
   (SELECT count(*)::int FROM public.ct_events a WHERE a.login_id=e.id) AS actions
   FROM public.ct_events e LEFT JOIN public.ct_colleges c ON c.id=e.college_id
   ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
   ORDER BY e.id DESC LIMIT 30 OFFSET ?`,
      [...args, offset],
    );
    return { rows, total: rows[0]?.total || 0 };
  }),
);
router.get(
  '/activity/:id',
  creator,
  wrap(async (req) => {
    const [[entry]] = await db.query(
      `SELECT ${eventColumns} FROM public.ct_events e LEFT JOIN public.ct_colleges c ON c.id=e.college_id WHERE e.id=?`,
      [+req.params.id],
    );
    check(entry, 'Entry not found', 404);
    const login = entry.login_id || (entry.kind === 'login' ? entry.id : null);
    if (!login) return { entry, rows: [entry], total: 1 };
    const [rows] = await db.query(
      `SELECT ${eventColumns},count(*) OVER()::int AS total FROM public.ct_events e LEFT JOIN public.ct_colleges c ON c.id=e.college_id
 WHERE e.login_id=? OR e.id=? ORDER BY e.id LIMIT 50 OFFSET ?`,
      [login, login, Math.max(0, parseInt(req.query.offset) || 0)],
    );
    return { entry, rows, total: rows[0]?.total || 0 };
  }),
);
router.get(
  '/insights',
  creator,
  wrap(async () => {
    const [trend] = await db.query(`SELECT to_char(day,'YYYY-MM-DD') AS day,
 count(e.id) FILTER (WHERE e.kind='login')::int AS logins,
 count(e.id) FILTER (WHERE e.kind='change')::int AS changes
 FROM generate_series(date_trunc('day',NOW() AT TIME ZONE 'Asia/Kolkata')-interval '29 days',date_trunc('day',NOW() AT TIME ZONE 'Asia/Kolkata'),interval '1 day') AS day
 LEFT JOIN public.ct_events e ON e.created_at>=(day AT TIME ZONE 'Asia/Kolkata') AND e.created_at<((day+interval '1 day') AT TIME ZONE 'Asia/Kolkata')
 GROUP BY day ORDER BY day`);
    const [recent] = await db.query(
      `SELECT ${eventColumns} FROM public.ct_events e LEFT JOIN public.ct_colleges c ON c.id=e.college_id WHERE kind='login' ORDER BY e.id DESC LIMIT 5`,
    );
    return { trend, recent };
  }),
);
module.exports = router;

const activity = require('./activity');
const db = require('../config/db');
const tenant = require('./context');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const keys = () => require('../middleware/authMiddleware');
const deny = () => {
  throw Error('Invalid account, college code or session. Please sign in again.');
};
function allowed(c) {
  return c.state === 'enabled' && (c.legacy || +new Date(c.expires_at) > Date.now());
}
function status(c) {
  if (c.state !== 'enabled')
    return {
      pending: 'Pending payment',
      archived: 'Archived',
      cancelled: 'Cancelled',
      suspended: 'Suspended',
    }[c.state];
  if (!allowed(c)) return 'Expired';
  return !c.legacy && +new Date(c.expires_at) - Date.now() <= 7 * 86400000 ? 'Expiring soon' : 'Active';
}
async function one(sql, args) {
  const [[r]] = await db.query(sql, args);
  if (!r) deny();
  return r;
}
function issue(u, c = null, operator = null, loginId = null) {
  const claim = {
    loginId,
    uid: u.id,
    cid: c?.id || 0,
    ver: u.session_version,
    cv: c?.version || 0,
    operator,
  };
  const info = c
    ? { id: c.id, name: c.name, code: c.code, logo: c.logo, status: status(c), allowed: allowed(c) }
    : null;
  return {
    user: {
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      departmentId: u.department_id,
      departmentName: u.department_name,
      departmentCode: u.department_code,
      college: info,
      operator: !!operator,
    },
    accessToken: jwt.sign({ ...claim, kind: 'access' }, keys().JWT_SECRET, {
      expiresIn: operator ? '30m' : '8h',
    }),
    refreshToken: operator
      ? null
      : jwt.sign({ ...claim, kind: 'refresh' }, keys().JWT_REFRESH_SECRET, { expiresIn: '7d' }),
  };
}
const selectUser = `SELECT u.*,d.name AS department_name,d.code AS department_code
  FROM users u LEFT JOIN departments d ON d.id=u.department_id
  WHERE u.is_active AND (u.role<>'STUDENT' OR EXISTS(SELECT 1 FROM students s WHERE s.id=u.student_id AND s.active)) AND `;
const creator = `SELECT slot AS id,name,email,version AS session_version,'SUPER_ADMIN' AS role,password_hash FROM public.ct_creators WHERE password_hash IS NOT NULL AND `;
async function login(email, password, code = '') {
  if (typeof email !== 'string' || typeof password !== 'string' || !password || typeof code !== 'string')
    deny();
  const e = email.trim().toLowerCase();
  let u, c;
  if (!code) [[u]] = await db.query(creator + 'email=?', [e]);
  if (!u) {
    c = await one("SELECT * FROM public.ct_colleges WHERE code=? AND state NOT IN ('pending','archived')", [
      code.trim().toUpperCase() || 'C0001',
    ]);
    u = await tenant.run(c.id, () => one(selectUser + 'lower(u.email)=?', [e]));
  }
  if (!(await bcrypt.compare(password, u.password_hash))) deny();
  if (c) {
    await tenant.run(c.id, () => db.query('UPDATE users SET last_login_at=NOW() WHERE id=?', [u.id]));
    await db.query('UPDATE public.ct_colleges SET last_seen=NOW(),logins=logins+1 WHERE id=?', [c.id]);
  }
  return issue(u, c, null, await activity.login(db, u, c));
}
async function resolve(token, refresh = false) {
  const t = jwt.verify(token, refresh ? keys().JWT_REFRESH_SECRET : keys().JWT_SECRET, {
    algorithms: ['HS256'],
  });
  if (t.kind !== (refresh ? 'refresh' : 'access')) deny();
  if (t.cid === 0)
    return { u: await one(creator + 'slot=? AND version=?', [t.uid, t.ver]), c: null, loginId: t.loginId };
  const c = await one(
    "SELECT * FROM public.ct_colleges WHERE id=? AND version=? AND state NOT IN ('archived','pending')",
    [t.cid, t.cv],
  );
  const owner = t.operator
    ? await one(creator + 'slot=? AND version=?', [t.operator.id, t.operator.ver])
    : null;
  const u = await tenant.run(c.id, () => one(selectUser + 'u.id=? AND u.session_version=?', [t.uid, t.ver]));
  if (t.operator && u.role !== 'ADMIN') deny();
  return { u, c, operator: t.operator, owner, loginId: t.loginId };
}
async function refreshToken(token) {
  const { u, c, loginId } = await resolve(token, true);
  return issue(u, c, null, loginId);
}
function gate(type) {
  return async (req, res, next) => {
    try {
      const { u, c, operator, owner, loginId } = await resolve(
        (req.headers.authorization || '').replace(/^Bearer /, ''),
      );
      if (type !== 'logout' && (type === 'super') !== !c) return res.sendStatus(403);
      if (c && type === 'paid' && !allowed(c))
        return res.status(402).json({ error: 'Subscription ' + status(c), status: status(c) });
      if (c && type === 'paid' && !req.studentSafe) {
        const area = req.baseUrl.toLowerCase().split('/').pop();
        if (
          u.role === 'ADMIN' &&
          !(area === 'auth' || (area === 'departments' && ['GET', 'POST'].includes(req.method)))
        )
          return res.sendStatus(403);
        if (
          u.role === 'PLACEMENT' &&
          !(
            area === 'auth' ||
            (area === 'reports' && (req.method === 'GET' || req.path === '/dashboard/export')) ||
            (area === 'departments' && req.method === 'GET')
          )
        )
          return res.sendStatus(403);
      }
      if (c && type === 'paid' && u.role === 'STUDENT' && !req.studentSafe) return res.sendStatus(403);
      const { password_hash, session_version, ...safe } = u;
      req.user = safe;
      req.college = c;
      req.operator = operator;
      req.actor = (owner || u).email;
      req.loginId = loginId;
      res.set('Cache-Control', 'no-store');
      return activity.track(
        req,
        res,
        { login: loginId, actor: req.actor, name: (owner || u).name, role: (owner || u).role },
        () => (c ? tenant.run(c.id, next) : next()),
      );
    } catch (e) {
      return res.status(401).json({ error: 'Session invalid or expired. Please sign in again.' });
    }
  };
}
module.exports = { login, refreshToken, gate, issue, allowed, status };

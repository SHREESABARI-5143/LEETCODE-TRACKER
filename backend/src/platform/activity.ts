const { AsyncLocalStorage } = require('node:async_hooks');
const scope = new AsyncLocalStorage();
const current = () => scope.getStore();
async function bind(client) {
  const info = current();
  if (info) await client.query("SELECT set_config('codetrack.audit',$1,true)", [JSON.stringify(info)]);
}
async function record(q, id, actor, action, reason = '', kind = 'event', target = null, changes = null) {
  const ctx = current();
  const by = ctx?.actor === actor ? ctx : null;
  await q.query(
    `INSERT INTO public.ct_events(college_id,actor,action,reason,kind,target,changes,actor_role,actor_name,login_id)
 VALUES(?,?,?,?,?,?,?,?,?,?)`,
    [
      id,
      actor,
      action,
      reason,
      kind,
      target,
      changes ? JSON.stringify(changes) : null,
      by?.role,
      by?.name,
      by?.login,
    ],
  );
}
async function login(db, u, c) {
  const [[row]] = await db.query(
    `INSERT INTO public.ct_events(college_id,actor,actor_name,actor_role,kind,action)
  VALUES(?,?,?,?,'login','Signed in') RETURNING id`,
    [c?.id, u.email, u.name, u.role],
  );
  return row.id;
}
function track(req, res, identity, next) {
  return scope.run(identity, () => {
    const path = req.originalUrl.split('?')[0];
    const label = /\/export(\/|$)|\/contest-report$/.test(path)
      ? 'Report exported'
      : /\/(sync|sync-all|refresh-all|refresh-by-year|evaluate)(\/|$)/.test(path)
        ? 'Sync requested'
        : /\/upload\/commit$/.test(path)
          ? 'Roster import committed'
          : /\/platform\/renew$/.test(path)
            ? 'Renewal checkout opened'
            : null;
    if (label)
      res.once('finish', () =>
        scope.run(identity, () => {
          if (res.statusCode < 300)
            record(
              require('../config/db'),
              req.college?.id,
              identity.actor,
              label,
              '',
              'action',
              path.slice(0, 150),
            ).catch(() => console.warn('Activity write failed'));
        }),
      );
    return next();
  });
}
async function triggers(conn) {
  for (const [table, label] of Object.entries({
    users: 'Account',
    departments: 'Department',
    students: 'Student',
    proctors: 'Proctor',
    question_lists: 'Question list',
    question_list_items: 'Question',
  })) {
    await conn.query(`CREATE OR REPLACE TRIGGER ct_record AFTER INSERT OR UPDATE OR DELETE ON ${table}
   FOR EACH ROW EXECUTE FUNCTION public.ct_record_change('${label}')`);
  }
}
module.exports = { current, bind, login, record, track, triggers };

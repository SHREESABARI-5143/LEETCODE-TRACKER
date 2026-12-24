const { AsyncLocalStorage } = require('node:async_hooks');
const context = new AsyncLocalStorage();
function schema(id) {
  if (!Number.isSafeInteger(id) || id < 1) throw Error('Invalid college');
  return id === 1 ? 'public' : 'college_' + id;
}
function run(id, fn) {
  schema(id);
  return context.run(id, fn);
}
const current = () => context.getStore() ?? 1;
async function each(fn) {
  const db = require('../config/db');
  const [rows] = await db.query(
    "SELECT id FROM public.ct_colleges WHERE state='enabled' AND (legacy OR expires_at>NOW()) ORDER BY id",
  );
  for (const { id } of rows) {
    try {
      await run(id, fn);
    } catch (e) {
      console.warn('College job failed', id, e.message);
    }
  }
}
module.exports = { current, run, schema, each };

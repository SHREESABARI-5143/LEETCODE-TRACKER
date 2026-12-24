const db = require('../config/db');
const tenant = require('./context');
const access = require('./access');
const axios = require('axios');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const env = process.env;
const plans = { monthly: { amount: 99900, days: 30 }, annual: { amount: 999900, days: 365 } };
const origin = () => env.APP_URL || 'https://codetrackapp.onrender.com';
const secret = () => require('../middleware/authMiddleware').JWT_REFRESH_SECRET;
const sign = (data, expiresIn = '48h') =>
  jwt.sign({ ...data, purpose: 'college-action' }, secret(), { expiresIn });
function decode(token) {
  const t = jwt.verify(token, secret(), { algorithms: ['HS256'] });
  check(t.purpose === 'college-action', 'Invalid link');
  return t;
}
function check(ok, message = 'Invalid request', status = 400) {
  if (!ok) throw Object.assign(Error(message), { http: status });
}
async function tx(fn) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}
async function audit(q, id, actor, action, reason = '') {
  await q.query('INSERT INTO public.ct_events(college_id,actor,action,reason) VALUES (?,?,?,?)', [
    id,
    actor,
    action,
    reason,
  ]);
}
async function mail(q, c, subject, body, dedup, purpose = null, to = c.email) {
  if (!to) return;
  await q.query(
    `INSERT INTO public.ct_mail(college_id,recipient,subject,body,dedup,purpose)
    VALUES(?,?,?,?,?,?) ON CONFLICT(dedup) DO NOTHING`,
    [c.id, to, subject, body, dedup, purpose],
  );
}
function configured() {
  return !!(
    env.RESEND_API_KEY &&
    env.EMAIL_FROM &&
    env.RAZORPAY_KEY_ID?.startsWith('rzp_test_') &&
    env.RAZORPAY_KEY_SECRET &&
    env.RAZORPAY_WEBHOOK_SECRET
  );
}
async function order(q, c, plan) {
  check(Object.hasOwn(plans, plan), 'Choose a plan');
  const p = plans[plan];
  const [[o]] = await q.query(
    `INSERT INTO public.ct_orders(college_id,plan,amount,days)
    VALUES(?,?,?,?) ON CONFLICT(college_id) WHERE status='pending' DO UPDATE SET college_id=excluded.college_id RETURNING *`,
    [c.id, plan, p.amount, p.days],
  );
  return o;
}
const provider = () =>
  axios.create({
    baseURL: 'https://api.razorpay.com/v1/',
    timeout: 12000,
    auth: { username: env.RAZORPAY_KEY_ID, password: env.RAZORPAY_KEY_SECRET },
  });
async function checkout(c, o) {
  check(configured(), 'Razorpay test mode and Resend need configuration.', 503);
  check(
    c.verified && ['pending', 'enabled', 'cancelled'].includes(c.state) && o.status === 'pending',
    'Order unavailable',
  );
  if (!o.url) {
    const ref = o.id.replace(/-/g, '');
    let link;
    try {
      link = (
        await provider().post('payment_links', {
          amount: o.amount,
          currency: 'INR',
          accept_partial: false,
          reference_id: ref,
          description: 'CodeTrack test • ' + o.days + ' days',
          notify: { sms: false, email: false },
          callback_url: origin() + '/subscription-result',
          callback_method: 'get',
        })
      ).data;
    } catch (e) {
      const { data } = await provider().get('payment_links', { params: { reference_id: ref } });
      link = data.payment_links?.find((l) => l.reference_id === ref);
    }
    check(
      link?.id &&
        link.amount === o.amount &&
        link.currency === 'INR' &&
        link.reference_id === ref &&
        /^https:\/\/(rzp\.io|rzp\.io\.in|razorpay\.com|rzp\.in)\//i.test(link.short_url),
      'Payment link unavailable',
      502,
    );
    [[o]] = await db.query(
      "UPDATE public.ct_orders SET link_id=?,url=? WHERE id=? AND status='pending' RETURNING *",
      [link.id, link.short_url, o.id],
    );
  }
  check(o?.url, 'Order already processed');
  return {
    id: o.id,
    amount: o.amount,
    days: o.days,
    url: o.url,
    qr: await require('qrcode').toDataURL(o.url, { width: 240, margin: 2 }),
  };
}
async function settle(link, payment) {
  return tx(async (q) => {
    const [[initial]] = await q.query('SELECT college_id FROM public.ct_orders WHERE link_id=?', [link.id]);
    check(initial, 'Unknown order');
    const [[c]] = await q.query('SELECT * FROM public.ct_colleges WHERE id=? FOR UPDATE', [
      initial.college_id,
    ]);
    const [[o]] = await q.query('SELECT * FROM public.ct_orders WHERE link_id=? FOR UPDATE', [link.id]);
    if (o.status === 'paid') return { duplicate: true };
    // Cancellation and suspension must win over an older outstanding payment link.
    if (['cancelled', 'suspended'].includes(c.state)) {
      const [[stop]] = await q.query(
        "SELECT created_at FROM public.ct_events WHERE college_id=? AND action IN ('suspend','cancel') ORDER BY id DESC LIMIT 1",
        [c.id],
      );
      if (stop && stop.created_at >= o.created_at) {
        await q.query("UPDATE public.ct_orders SET status='void',payment_id=? WHERE id=?", [
          payment.id,
          o.id,
        ]);
        await audit(q, c.id, 'Razorpay', 'Payment requires refund review', payment.id);
        return { review: true };
      }
    }
    check(
      o.status === 'pending' && c.verified && ['pending', 'enabled', 'cancelled'].includes(c.state),
      'Inactive order',
    );
    check(
      link.status === 'paid' &&
        link.reference_id === o.id.replace(/-/g, '') &&
        link.amount_paid === o.amount &&
        link.currency === 'INR' &&
        payment.status === 'captured' &&
        payment.amount === o.amount &&
        payment.currency === 'INR' &&
        payment.id,
      'Payment mismatch',
    );
    const first = c.state === 'pending';
    const [[updated]] = await q.query(
      `UPDATE public.ct_colleges SET state='enabled',plan=?,
      start_at=CASE WHEN state='enabled' AND expires_at>NOW() THEN start_at ELSE NOW() END,
      renewed_at=CASE WHEN state='pending' THEN NULL ELSE NOW() END,
      expires_at=(CASE WHEN state='enabled' AND expires_at>NOW() THEN expires_at ELSE NOW() END)+make_interval(days=>?::int),
      cancel_request=NULL WHERE id=? RETURNING *`,
      [o.plan, o.days, c.id],
    );
    const [[receipt]] = await q.query(
      "UPDATE public.ct_orders SET status='paid',confirmed_at=NOW(),ends_at=?,payment_id=? WHERE id=? RETURNING *",
      [updated.expires_at, payment.id, o.id],
    );
    if (first) {
      const schema = tenant.schema(c.id);
      await q.query('CREATE SCHEMA ' + schema);
      await q.query('SET LOCAL search_path TO ' + schema);
      await tenant.run(c.id, () => db.runMigrations(q));
      await q.query(
        "INSERT INTO users(name,email,role,is_active,password_hash) VALUES (?,?,'ADMIN',false,'!')",
        [c.representative, c.email],
      );
    }
    await audit(q, c.id, 'Razorpay', first ? 'Activated' : 'Renewed', payment.id);
    await mail(
      q,
      c,
      first ? 'Welcome to CodeTrack · Set up your administrator account' : 'CodeTrack renewal confirmed',
      [
        'Test payment confirmed: INR ' + o.amount / 100 + ' · ' + payment.id,
        'Receipt ' + o.id,
        'Confirmed ' + receipt.confirmed_at.toISOString(),
        'Plan ' + o.plan + ' · ' + o.days + ' days',
        'Start ' + updated.start_at.toISOString(),
        'Expiry ' + updated.expires_at.toISOString(),
        'Subscription ' + c.subscription_id,
        'Administrator ' + c.email,
      ].join('\n'),
      'paid:' + o.id,
      first ? 'setup' : null,
    );
    return { code: c.code };
  });
}
async function webhook(req, res) {
  try {
    check(configured(), 'Not configured', 503);
    const signature = Buffer.from(req.get('x-razorpay-signature') || '', 'hex');
    const digest = crypto.createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET).update(req.body).digest();
    check(
      signature.length === digest.length && crypto.timingSafeEqual(digest, signature),
      'Invalid signature',
      401,
    );
    const body = JSON.parse(req.body.toString());
    if (body.event === 'payment_link.paid') {
      const link = body.payload.payment_link.entity,
        p = body.payload.payment.entity;
      const { data } = await provider().get('payments/' + encodeURIComponent(p.id));
      check(
        data.id === p.id && data.captured === true && (!link.order_id || data.order_id === link.order_id),
        'Unverified capture',
      );
      await settle(link, data);
      void dispatch();
    } else if (['payment_link.cancelled', 'payment_link.expired'].includes(body.event)) {
      await db.query("UPDATE public.ct_orders SET status='failed' WHERE link_id=? AND status='pending'", [
        body.payload.payment_link.entity.id,
      ]);
    }
    res.sendStatus(200);
  } catch (e) {
    res.sendStatus(e.http || 503);
  }
}
async function dispatch() {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) return;
  try {
    const [jobs] =
      await db.query(`WITH ready AS (SELECT id FROM public.ct_mail WHERE sent_at IS NULL AND next_at<=NOW()
      ORDER BY created_at LIMIT 30 FOR UPDATE SKIP LOCKED)
      UPDATE public.ct_mail m SET next_at=NOW()+interval '2 minutes',attempts=attempts+1 FROM ready r,public.ct_colleges c
      WHERE m.id=r.id AND c.id=m.college_id RETURNING m.*,c.name,c.code`);
    for (const j of jobs) {
      const url = j.purpose
        ? origin() + '/activate#' + (j.purpose === 'verify' ? 'verify.' : '') + sign({ mid: j.id })
        : '';
      const text = [
        j.name + ' · College ID ' + j.code,
        j.body,
        url ? 'Open within 48 hours: ' + url : '',
        'Login ' + origin() + '/login?college=' + j.code,
        'Support ' + (env.SUPPORT_EMAIL || env.EMAIL_FROM),
      ]
        .filter(Boolean)
        .join('\n\n');
      try {
        await axios.post(
          'https://api.resend.com/emails',
          { from: env.EMAIL_FROM, to: [j.recipient], subject: j.subject, text },
          {
            timeout: 8000,
            headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Idempotency-Key': j.id },
          },
        );
        await db.query('UPDATE public.ct_mail SET sent_at=NOW() WHERE id=?', [j.id]);
      } catch (e) {
        console.warn('Mail pending', j.id, e.response?.status);
      }
      await new Promise((r) => setTimeout(r, 550));
    }
  } catch (e) {
    console.warn('Delivery queue unavailable');
  }
}
async function lifecycle() {
  const [rows] = await db.query(`SELECT *,ceil(extract(epoch FROM (expires_at-NOW()))/86400)::int AS remaining
    FROM public.ct_colleges WHERE state='enabled' AND expires_at<=NOW()+interval '7 days'`);
  for (const c of rows) {
    const n = c.remaining <= 0 ? 0 : c.remaining <= 3 ? 3 : 7;
    const subject = n ? 'CodeTrack expires within ' + n + ' days' : 'Your CodeTrack subscription has expired';
    await mail(
      db,
      c,
      subject,
      'Expiry ' + c.expires_at.toISOString() + ' · Sign in to renew.',
      'expiry:' + c.id + ':' + c.expires_at.toISOString() + ':' + n,
    );
  }
  await dispatch();
}
module.exports = {
  check,
  plans,
  configured,
  tx,
  order,
  audit,
  mail,
  sign,
  decode,
  settle,
  checkout,
  dispatch,
  lifecycle,
  webhook,
};

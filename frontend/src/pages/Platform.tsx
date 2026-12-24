import React, { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { ArrowUpRight, ArrowLeft, Download, Plus, LogOut } from 'lucide-react';
import { useAuthStore } from '../store/authStore';
import './platform.css';

const money = (v: any) => '₹' + (Number(v || 0) / 100).toLocaleString('en-IN');
const date = (v: any) =>
  v
    ? new Date(v).toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        dateStyle: 'medium',
        timeStyle: 'short',
      }) + ' IST'
    : '—';

async function api(path: string, body?: any) {
  const r = await fetch('/api/platform/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + useAuthStore.getState().token },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok)
    throw Error(
      data.error || (r.status === 401 ? 'Session ended. Sign in again.' : 'This action is unavailable.'),
    );
  return data;
}
function useData(path: string) {
  const [data, set] = useState<any>(),
    [error, fail] = useState(''),
    [key, bump] = useState(0);
  useEffect(() => {
    const f = () => bump((k) => k + 1);
    window.addEventListener('rank-refresh', f);
    return () => window.removeEventListener('rank-refresh', f);
  }, []);
  useEffect(() => {
    let dead = false;
    set(undefined);
    fail('');
    if (path)
      api(path)
        .then((d) => {
          if (!dead) set(d);
        })
        .catch((e) => {
          if (!dead) fail(e.message);
        });
    return () => {
      dead = true;
    };
  }, [path, key]);
  return {
    data,
    reload: () => bump((k) => k + 1),
    wait: error ? (
      <p role="alert">
        {error} <button onClick={() => bump((k) => k + 1)}>Retry</button>
      </p>
    ) : (
      <p role="status">Loading…</p>
    ),
  };
}
function Form({ submit, label, children }: any) {
  const [busy, set] = useState(false),
    [error, fail] = useState('');
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        if (busy) return;
        set(true);
        fail('');
        try {
          await submit(Object.fromEntries(new FormData(form)));
          form.reset();
        } catch (e: any) {
          fail(e.message);
        } finally {
          set(false);
        }
      }}
    >
      <div className="ct-grid">{children}</div>
      {error && <p role="alert">{error}</p>}
      <button disabled={busy} className="primary">
        {busy ? 'Working…' : label}
        <ArrowUpRight size={15} />
      </button>
    </form>
  );
}
function Field({ name, label, type = 'text', value = '', optional = false, ...props }: any) {
  return (
    <label>
      {label}
      {optional ? ' (optional)' : ''}
      <input
        name={name}
        required={!optional}
        defaultValue={value || ''}
        type={type}
        maxLength={120}
        {...props}
      />
    </label>
  );
}
function Fields({ c = {} }: any) {
  return (
    <>
      <Field name="name" label="College name" value={c.name} />
      {!c.id && <Field name="email" type="email" label="Official college email" />}
      <Field name="phone" type="tel" label="Contact number" value={c.phone} />
      <Field name="address" label="Address" maxLength={500} value={c.address} />
      <Field name="website" label="Website" type="url" value={c.website} optional />
      {c.id && <Field name="logo" label="HTTPS logo URL" type="url" value={c.logo} optional />}
      <Field name="representative" label="Representative" value={c.representative} />
      <Field name="designation" label="Designation" value={c.designation} />
      {!c.id && <Field name="estimate" label="Approximate students" type="number" min={1} />}
    </>
  );
}
function Plans() {
  return (
    <label>
      Test subscription
      <select name="plan">
        <option value="monthly">₹999 · 30 days</option>
        <option value="annual">₹9,999 · 365 days</option>
      </select>
    </label>
  );
}
function Partner({ internal = false }: any) {
  const [result, set] = useState<any>();
  const { data } = useData('plans');
  return (
    <section>
      <h2>{internal ? 'Add a college' : 'Register your college'}</h2>
      {result ? (
        <>
          <h3>Registration received · {result.code}</h3>
          <p>Order {result.order}</p>
          <p>
            {result.ready
              ? 'Check the official inbox to verify the address and open test checkout.'
              : 'Email and payments are awaiting provider configuration. A creator can resend the verification link once connected.'}
          </p>
          <a href={internal ? '/platform' : '/login'}>Continue →</a>
        </>
      ) : (
        <>
          <p>
            The official mailbox will receive a verification link and the first administrator invitation.
            Access starts when Razorpay confirms payment.
          </p>
          {data && !data.ready && (
            <p className="note">
              Test registration only. Email delivery and checkout are awaiting configuration.
            </p>
          )}
          <Form
            label="Submit registration"
            submit={async (d: any) => set(await api(internal ? 'create' : 'register', d))}
          >
            <Fields />
            <Plans />
          </Form>
        </>
      )}
    </section>
  );
}
function Checkout({ order }: any) {
  return (
    <section className="checkout">
      <div className="tag">Razorpay · Test mode</div>
      <h2>
        {money(order.amount)} for {order.days} days
      </h2>
      <img src={order.qr} width="210" alt="Scan to open Razorpay checkout" />
      <p>
        Scan to open the hosted checkout. Use a test payment method only. UPI availability depends on
        Razorpay.
      </p>
      <a className="primary" href={order.url}>
        Open test checkout ↗
      </a>
      <p>Order {order.id}</p>
    </section>
  );
}
function Activate() {
  const token = location.hash.slice(1);
  const [result, set] = useState<any>();
  const minimum = token.startsWith('creator.') ? 6 : 14;
  const verify = token.startsWith('verify.');
  if (result?.url) return <Checkout order={result} />;
  if (result?.login)
    return (
      <section>
        <h2>Password saved</h2>
        <a href={'/login' + (result.code ? '?college=' + result.code : '')}>Sign in to CodeTrack →</a>
      </section>
    );
  return (
    <section>
      <h2>{verify ? 'Verify your college email' : 'Set your account password'}</h2>
      <Form
        label={verify ? 'Verify and show payment QR' : 'Save password'}
        submit={async (d: any) => {
          if (!verify && d.pass !== d.confirm) throw Error('Passwords do not match');
          set(await api('activate', { token: verify ? token.slice(7) : token, pass: d.pass }));
        }}
      >
        {!verify && (
          <>
            <Field
              name="pass"
              label={`New password · ${minimum}+ characters`}
              type="password"
              autoComplete="new-password"
              minLength={minimum}
            />
            <Field name="confirm" label="Repeat password" type="password" autoComplete="new-password" />
          </>
        )}
      </Form>
    </section>
  );
}
function Metrics({ values }: any) {
  return (
    <div className="ct-grid metrics">
      {Object.entries(values).map(([k, v]) => (
        <section key={k}>
          <small>{k}</small>
          <strong>{String(v)}</strong>
        </section>
      ))}
    </div>
  );
}
function Table({ cols, rows }: any) {
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            {cols.map((k: string) => (
              <th key={k}>{k}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r: any[], i: number) => (
            <tr key={i}>
              {r.map((v, j) => (
                <td key={j}>{v ?? '—'}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p>No records to display.</p>}
    </div>
  );
}
function csv(name: string, rows: any[][]) {
  const text = rows
    .map((r) =>
      r
        .map(
          (x) =>
            '"' +
            String(x ?? '')
              .replace(/^\s*[=+@-]/, "'$&")
              .replaceAll('"', '""') +
            '"',
        )
        .join(','),
    )
    .join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  a.download = name + '.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function Tag({ c }: any) {
  return (
    <span className={'tag ' + (['Active', 'Expiring soon'].includes(c.status) ? 'enabled' : '')}>
      {c.status}
    </span>
  );
}
function Events({ rows }: any) {
  return (
    <section>
      <h2>Activity log</h2>
      <Table
        cols={['Time', 'College', 'Activity', 'Details', 'By']}
        rows={rows.map((e: any) => [date(e.created_at), e.name, e.action, e.reason, e.actor])}
      />
    </section>
  );
}
function Directory() {
  const { data, wait } = useData('colleges');
  const [search, set] = useState('');
  if (!data) return wait;
  const list = data.rows.filter((c: any) => c.state !== 'archived');
  const sum = (k: string) => money(list.reduce((s: number, c: any) => s + Number(c[k] || 0), 0));
  const rows = list.filter((c: any) =>
    [c.code, c.name, c.email, c.admins, c.status].join(' ').toLowerCase().includes(search.toLowerCase()),
  );
  const cols = [
    'College ID',
    'Institution',
    'Official email',
    'Administrator',
    'Students',
    'Staff',
    'Plan',
    'Payment',
    'Start',
    'Expiry',
    'Status',
    '7d synced',
    'Logins',
    'Last login',
    'Registered',
  ];
  const report = rows.map((c: any) => [
    c.code,
    c.name,
    c.email,
    c.admins,
    c.students || 0,
    c.staff || 0,
    c.plan,
    c.pending ? 'Pending ' + money(c.pending) : c.legacy ? 'Legacy' : c.revenue > 0 ? 'Paid' : 'Unpaid',
    date(c.start_at),
    date(c.expires_at),
    c.status,
    c.synced || 0,
    c.logins,
    date(c.last_seen),
    date(c.created_at),
  ]);
  return (
    <>
      <div className="line">
        <div>
          <small>Creator workspace</small>
          <h1>College Management</h1>
        </div>
        <a className="primary" href="/platform?add=1">
          <Plus size={17} /> Add college
        </a>
      </div>
      <Metrics
        values={{
          'Registered colleges': list.length,
          'Active subscriptions': list.filter(
            (c: any) => !c.legacy && ['Active', 'Expiring soon'].includes(c.status),
          ).length,
          Expired: list.filter((c: any) => c.status === 'Expired').length,
          Cancelled: list.filter((c: any) => c.status === 'Cancelled').length,
          'Test revenue': sum('revenue'),
          'Pending payments': sum('pending'),
        }}
      />
      <section>
        <div className="line">
          <h2>Colleges · newest first</h2>
          <button onClick={() => csv('CodeTrack-colleges', [cols, ...report])}>
            <Download size={15} /> Export CSV
          </button>
        </div>
        <input
          aria-label="Search colleges"
          placeholder="Find a college, email, ID or status"
          value={search}
          onChange={(e) => set(e.target.value)}
        />
        <Table
          cols={['Actions', ...cols]}
          rows={report.map((r: any[], i: number) => [
            <a href={'/platform?id=' + rows[i].id}>
              Manage ↗ {rows[i].cancel_request && '· Cancellation requested'}
            </a>,
            ...r.map((v, j) => (j === 10 ? <Tag c={rows[i]} /> : v)),
          ])}
        />
        <p>
          {data.ready
            ? 'Razorpay test checkout configured'
            : 'Test checkout and notifications awaiting configuration'}{' '}
          · {data.queue.pending} emails queued. Legacy workspaces are excluded from paid totals.
        </p>
      </section>
      <Events rows={data.events} />
    </>
  );
}
function History({ c }: any) {
  const [receipt, set] = useState<any>();
  return (
    <section>
      <h2>Payment history</h2>
      <Table
        cols={['Order', 'Plan', 'Amount', 'State', 'Transaction', 'Confirmed', 'Receipt']}
        rows={c.orders.map((o: any) => [
          o.id,
          o.plan,
          money(o.amount),
          o.status,
          o.payment_id,
          date(o.confirmed_at),
          o.status === 'paid' ? <button onClick={() => set(o)}>Receipt</button> : '—',
        ])}
      />
      {receipt && (
        <article className="receipt">
          <h2>CodeTrack · Test payment receipt</h2>
          <p>
            {c.name} · {c.code} · {c.email}
          </p>
          <p>
            Order {receipt.id} · Transaction {receipt.payment_id}
          </p>
          <p>
            {money(receipt.amount)} · {receipt.days} days · {date(receipt.confirmed_at)} through{' '}
            {date(receipt.ends_at)}
          </p>
          <button onClick={() => window.print()}>Print / Save PDF</button>
        </article>
      )}
    </section>
  );
}
function Billing({ id }: any) {
  const { data: c, wait } = useData(id ? 'colleges/' + id : 'billing');
  const [order, pay] = useState<any>(),
    [action, set] = useState(''),
    [error, fail] = useState('');
  if (!c) return wait;
  if (order) return <Checkout order={order} />;
  async function open() {
    try {
      const s = await api('colleges/' + id + '/open', {});
      useAuthStore.setState({
        user: { ...s.user, role: 'admin' },
        institution: s.user.college,
        token: s.accessToken,
        refreshToken: null,
      });
      location.assign('/admin');
    } catch (e: any) {
      fail(e.message);
    }
  }
  const options: any = {
    edit: 'Edit details',
    resend: 'Resend verification',
    invite: 'Invite admin',
    extend: 'Extend subscription',
    suspend: 'Suspend',
    activate: 'Reactivate',
    cancel: 'Approve cancellation / revoke',
    archive: 'Delete · archive data',
  };
  return (
    <>
      {id && <a href="/platform">← College Management</a>}
      <div className="line">
        <h1>{c.name}</h1>
        <Tag c={c} />
      </div>
      <section>
        <h2>
          {c.code} · {c.plan}
        </h2>
        <p>
          {c.email} {c.phone} {c.website}
        </p>
        <p>
          {c.address} · {c.representative} {c.designation}
        </p>
        <p>Subscription ID {c.subscription_id}</p>
        <p>
          Start {date(c.start_at)} · Expiry {date(c.expires_at)} · Last renewal {date(c.renewed_at)}
        </p>
        {c.cancel_request && <p className="note">Cancellation requested · {c.cancel_request}</p>}
        {c.orders.some((o: any) => o.status === 'pending') && c.start_at && <p>Renewal pending</p>}
        {id && (
          <>
            <div className="line">
              {(c.start_at || c.legacy) && (
                <>
                  <button onClick={open}>Open college dashboard ↗</button>
                  <a href={'/platform?top=' + id}>Top 100 →</a>
                </>
              )}
            </div>
            {error && <p role="alert">{error}</p>}
            <div className="line">
              {Object.keys(options)
                .filter((k) =>
                  c.state === 'pending' ? ['edit', 'resend', 'archive'].includes(k) : k !== 'resend',
                )
                .map((k) => (
                  <button className={k === action ? 'primary' : ''} key={k} onClick={() => set(k)}>
                    {options[k]}
                  </button>
                ))}
            </div>
            {action && (
              <Form
                key={action}
                label={'Confirm · ' + options[action]}
                submit={async (d: any) => {
                  await api('colleges/' + id + '/manage', { ...d, action });
                  location.assign(action === 'archive' ? '/platform' : location.href);
                }}
              >
                {action === 'edit' && <Fields c={c} />}
                {action === 'extend' && (
                  <Field type="number" name="days" label="Extra days" min={1} max={365} />
                )}
                {action === 'invite' && (
                  <>
                    <Field name="name" label="Administrator name" />
                    <Field name="email" type="email" label="Administrator email" />
                  </>
                )}
                <Field name="reason" label="Reason for audit log" />
              </Form>
            )}
          </>
        )}
        {!id && !c.legacy && c.state !== 'suspended' && (
          <Form label="Renew subscription" submit={async (d: any) => pay(await api('renew', d))}>
            <Plans />
          </Form>
        )}
        {!id && c.state === 'enabled' && !c.cancel_request && (
          <details>
            <summary>Request cancellation</summary>
            <Form
              label="Request cancellation"
              submit={async (d: any) => {
                await api('cancel', d);
                location.reload();
              }}
            >
              <Field name="reason" label="Reason" />
            </Form>
          </details>
        )}
      </section>
      <History c={c} />
      {id && <Events rows={c.events} />}
    </>
  );
}
function Top({ id }: any) {
  const [dept, D] = useState(''),
    [year, Y] = useState(''),
    [n, N] = useState(100),
    [q, Q] = useState('');
  const { data, wait } = useData(
    (id ? 'colleges/' + id + '/' : '') + 'top?' + new URLSearchParams({ dept, year }),
  );
  const { data: college } = useData(id ? 'colleges/' + id : '');
  useEffect(() => {
    const interval = setInterval(() => {
      if (!document.hidden) window.dispatchEvent(new Event('rank-refresh'));
    }, 60000);
    return () => clearInterval(interval);
  }, []);
  return (
    <section>
      <h2>{college?.name} · Student leaderboard</h2>
      <p>Ranked by total problems solved. LeetCode rank breaks ties.</p>
      <div className="ct-grid">
        <input
          aria-label="Search students"
          placeholder="Name or student ID"
          value={q}
          onChange={(e) => Q(e.target.value)}
        />
        <select aria-label="Department" value={dept} onChange={(e) => D(e.target.value)}>
          <option value="">All departments</option>
          {data?.depts.map((d: any) => (
            <option key={d.name}>{d.name}</option>
          ))}
        </select>
        <select aria-label="Year" value={year} onChange={(e) => Y(e.target.value)}>
          <option value="">All years</option>
          {[1, 2, 3, 4].map((y) => (
            <option key={y} value={y}>
              Year {y}
            </option>
          ))}
        </select>
        <select aria-label="Limit" value={n} onChange={(e) => N(+e.target.value)}>
          {[10, 50, 100].map((i) => (
            <option key={i} value={i}>
              Top {i}
            </option>
          ))}
        </select>
      </div>
      {!data ? (
        wait
      ) : (
        <Table
          cols={[
            'Rank',
            'Student',
            'ID',
            'Department',
            'Year',
            'Score',
            'Easy',
            'Medium',
            'Hard',
            'Global rank',
            'Rating',
          ]}
          rows={data.rows
            .slice(0, n)
            .map((s: any, i: number) => [
              <b className={i < 3 ? 'tag' : ''}>#{i + 1}</b>,
              s.name,
              s.roll_number,
              s.department,
              s.year_of_study,
              s.score,
              s.easy_solved,
              s.medium_solved,
              s.hard_solved,
              s.ranking,
              s.contest_rating,
            ])
            .filter((r: any[]) => r.slice(1, 3).join(' ').toLowerCase().includes(q.toLowerCase()))}
        />
      )}
    </section>
  );
}
function Roster() {
  const { data, wait, reload } = useData('roster');
  const [entry, set] = useState<any>(),
    [q, Q] = useState(''),
    [message, M] = useState('');
  if (!data) return wait;
  const save = async (d: any) => {
    await api('roster', d);
    M('Student account updated.');
    set(null);
    reload();
  };
  return (
    <section>
      <div className="line">
        <h2>Student accounts</h2>
        <button onClick={() => set({})}>+ Add student</button>
        <a href="/admin/import">Import roster ↗</a>
      </div>
      {message && <p role="status">{message}</p>}
      {entry && (
        <Form
          key={entry.id || 'new'}
          label={'Save ' + (entry.name || 'student')}
          submit={(d: any) => save({ ...d, id: entry.id })}
        >
          {!entry.id && (
            <>
              <Field name="name" label="Full name" />
              <Field name="roll" label="Student ID" />
              <Field name="handle" label="LeetCode username" />
              <Field name="year" type="number" label="Year" min={1} max={4} />
              <label>
                Department
                <select name="department">
                  <option value="">Unassigned</option>
                  {data.depts.map((d: any) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          <Field name="email" type="email" label="Student login email" />
          <Field name="pass" type="password" label="Unique password (14+ characters)" minLength={14} />
        </Form>
      )}
      <input
        aria-label="Search roster"
        value={q}
        onChange={(e) => Q(e.target.value)}
        placeholder="Find a student"
      />
      <Table
        cols={['Student', 'ID', 'Year', 'Sign-in', 'Access']}
        rows={data.rows
          .filter((s: any) => (s.name + ' ' + s.roll_number).toLowerCase().includes(q.toLowerCase()))
          .map((s: any) => [
            <a href={'/admin/student/' + s.id}>{s.name}</a>,
            s.roll_number,
            s.year_of_study,
            s.email || <button onClick={() => set(s)}>Create login</button>,
            <button onClick={() => save({ id: s.id, active: !s.active }).catch((e) => M(e.message))}>
              {s.active ? 'Deactivate' : 'Activate'}
            </button>,
          ])}
      />
    </section>
  );
}
function Student() {
  const { data: s, wait } = useData('student');
  return s ? (
    <>
      <h1>{s.name}</h1>
      <p>
        {s.roll_number} · {s.department} · Year {s.year_of_study}
      </p>
      <Metrics
        values={{
          Solved: s.total_solved || 0,
          Easy: s.easy_solved || 0,
          Medium: s.medium_solved || 0,
          Hard: s.hard_solved || 0,
        }}
      />
      <Top />
    </>
  ) : (
    wait
  );
}
export default function Platform() {
  const { pathname: page } = useLocation();
  const { user, institution, logout } = useAuthStore();
  const params = new URLSearchParams(location.search);
  const isPublic = ['/partner', '/activate', '/subscription-result'].includes(page);
  const creator = user?.role === 'super_admin';
  if (!isPublic && (!user || (page === '/platform') !== creator))
    return <Navigate to={user ? '/' : '/login'} />;
  const id = Number(params.get('id')) || null,
    top = Number(params.get('top')) || null;
  return (
    <div className="ct">
      <header>
        <a href="/">
          <img src={institution?.logo || '/compass.svg'} alt="" width="38" />
          CodeTrack
        </a>
        <span>
          {isPublic ? 'Institution partnerships' : creator ? 'Platform administration' : institution?.name}
        </span>
        {user ? (
          <button
            onClick={async () => {
              await logout();
              location.assign('/login');
            }}
          >
            <LogOut size={15} /> Sign out
          </button>
        ) : (
          <a href="/login">Sign in →</a>
        )}
      </header>
      <main>
        {!isPublic && !creator && institution?.allowed !== false && (
          <a href="/">
            <ArrowLeft size={15} /> Dashboard
          </a>
        )}
        {page === '/partner' ? (
          <Partner />
        ) : page === '/activate' ? (
          <Activate />
        ) : page === '/subscription-result' ? (
          <section>
            <h2>Payment verification</h2>
            <p>
              Only a verified gateway confirmation activates a plan. Check your official mailbox for the
              receipt and setup instructions. If you already have an account, check your billing page.
            </p>
            <a href="/login">Sign in</a>
          </section>
        ) : creator ? (
          params.has('add') ? (
            <Partner internal />
          ) : id ? (
            <Billing id={id} />
          ) : top ? (
            <>
              <a href="/platform">← College Management</a>
              <Top id={top} />
            </>
          ) : (
            <Directory />
          )
        ) : page === '/subscription' ? (
          user?.role === 'admin' ? (
            <Billing />
          ) : (
            <section>
              <h2>Subscription {institution?.status}</h2>
              <p>Contact your college administrator to renew access.</p>
            </section>
          )
        ) : page === '/top' ? (
          <Top />
        ) : page === '/roster' ? (
          <Roster />
        ) : (
          <Student />
        )}
      </main>
    </div>
  );
}

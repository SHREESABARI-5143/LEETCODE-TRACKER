import React, { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { ArrowUpRight, ArrowLeft, Download, Plus, LogOut } from 'lucide-react';
import { useAuthStore } from '../store/authStore';
import './platform.css';
import './console.css';
import { Link, useSearchParams } from 'react-router-dom';
import {
  LayoutDashboard,
  Landmark,
  CreditCard,
  History as ClockIcon,
  ChevronRight,
  Users,
  GraduationCap,
  Building2,
  RefreshCw,
  CalendarDays,
  Search,
  ShieldCheck,
  ArrowRight,
  Activity,
} from 'lucide-react';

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
    archive: 'Archive institution',
  };
  return (
    <>
      {!id && (
        <div className="line">
          <h1>{c.name}</h1>
          <Tag c={c} />
        </div>
      )}
      <section>
        {id ? (
          <>
            <h2>Workspace access</h2>
            <p>
              Changes require a reason and appear in the activity log. Opening the dashboard switches this
              browser to a 30-minute administrator session.
            </p>
          </>
        ) : (
          <>
            {' '}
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
          </>
        )}
        {c.cancel_request && <p className="note">Cancellation requested · {c.cancel_request}</p>}
        {c.orders.some((o: any) => o.status === 'pending') && c.start_at && <p>Renewal pending</p>}
        {id && (
          <>
            <div className="line">
              {['Active', 'Expiring soon'].includes(c.status) && (
                <>
                  <button onClick={open}>Open college dashboard ↗</button>
                  <a href={'/platform/institutions/' + id + '/ranking'}>Top 100 →</a>
                </>
              )}
            </div>
            {error && <p role="alert">{error}</p>}
            <div className="line">
              {Object.keys(options)
                .filter(
                  (k) =>
                    c.state !== 'archived' &&
                    (
                      {
                        edit: true,
                        resend: c.state === 'pending',
                        invite: ['Active', 'Expiring soon'].includes(c.status),
                        extend: c.start_at && c.state === 'enabled',
                        suspend: c.state === 'enabled',
                        activate: ['cancelled', 'suspended'].includes(c.state),
                        cancel: ['enabled', 'suspended'].includes(c.state),
                        archive: !c.legacy,
                      } as any
                    )[k],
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
                <Field name="reason" label="Reason for audit log" maxLength={500} />
                <button type="button" onClick={() => set('')}>
                  Discard
                </button>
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
      {!id && <History c={c} />}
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
        <a href="/hod/import">Import roster ↗</a>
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
            <a href={'/hod/student/' + s.id}>{s.name}</a>,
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

  const isPublic = ['/partner', '/activate', '/subscription-result'].includes(page);
  const creator = user?.role === 'super_admin';
  if (!isPublic && (!user || page.startsWith('/platform') !== creator))
    return <Navigate to={user ? '/' : '/login'} />;
  if ((page === '/roster' && user?.role !== 'hod') || (page === '/top' && user?.role === 'admin'))
    return <Navigate to="/" replace />;
  if (creator && !isPublic) return <Console />;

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

const root = '/platform',
  inst = root + '/institutions',
  log = root + '/activity';
const nav: any[] = [
  ['', 'Overview', LayoutDashboard],
  ['institutions', 'Institutions', Landmark],
  ['subscriptions', 'Subscriptions', CreditCard],
  ['activity', 'Activity log', ClockIcon],
];
const total = (rows: any[], key: string) => rows.reduce((n, r) => n + Number(r[key] || 0), 0);
const fmt = (v: any) => Number(v || 0).toLocaleString('en-IN');
function Console() {
  const { user, logout } = useAuthStore(),
    { pathname, search } = useLocation();
  const [, , section = '', id, tab] = pathname.split('/');
  const { data, wait } = useData('colleges');
  const current = nav.find((n) => n[0] === section);
  const old = new URLSearchParams(search);
  if (!current) return <Navigate to={root} />;
  if (!section && (old.has('id') || old.has('add') || old.has('top')))
    return (
      <Navigate to={inst + '/' + (old.get('id') || (old.has('top') ? old.get('top') + '/ranking' : 'new'))} />
    );
  const c = data?.rows.find((r: any) => String(r.id) === id);
  return (
    <div className="ops">
      <aside>
        <Link className="brand" to={root}>
          <img src="/compass.svg" alt="" />
          CodeTrack
        </Link>
        <div className="over">Administration</div>
        <nav>
          {nav.map(([key, title, Icon]) => (
            <Link key={key} className={section === key ? 'selected' : ''} to={root + (key ? '/' + key : '')}>
              <Icon size={19} />
              {title}
            </Link>
          ))}
        </nav>
        <footer>
          <ShieldCheck size={21} />
          Super Admin
          <button
            title="Sign out"
            onClick={async () => {
              await logout();
              location.assign('/login');
            }}
          >
            <LogOut size={18} />
          </button>
        </footer>
      </aside>
      <div className="workspace">
        <div className="bar">
          <span>Workspace</span>
          <ChevronRight size={15} />
          <b>{current[1]}</b>
          <time>
            <CalendarDays size={16} />
            {date(Date.now()).split(',')[0]}
          </time>
          <button title="Refresh data" onClick={() => window.dispatchEvent(new Event('rank-refresh'))}>
            <RefreshCw size={16} />
          </button>
          <div className="avatar" title={user?.email}>
            {user?.email?.slice(0, 2).toUpperCase()}
          </div>
        </div>
        <main key={pathname}>
          {!data ? (
            wait
          ) : section === 'activity' ? (
            id ? (
              <Session id={id} />
            ) : (
              <Audit rows={data.rows} />
            )
          ) : id === 'new' ? (
            <div className="ct">
              <Partner internal />
            </div>
          ) : id ? (
            c ? (
              <Profile c={c} tab={tab} />
            ) : (
              <Link to={inst}>Institution unavailable · Return to directory</Link>
            )
          ) : section ? (
            <Directory data={data} billing={section === 'subscriptions'} />
          ) : (
            <Overview rows={data.rows} />
          )}
        </main>
      </div>
    </div>
  );
}
function Heading({ title, sub, children }: any) {
  return (
    <div className="flexline">
      <div>
        <h1>{title}</h1>
        <p>{sub}</p>
      </div>
      {children}
    </div>
  );
}
const add = (
  <Link className="btn gold" to={inst + '/new'}>
    <Plus size={17} />
    Add institution
  </Link>
);
function Stats({ items }: any) {
  return (
    <div className="stats">
      {items.map(([label, value, Icon]: any) => (
        <div className="box stat" key={label}>
          <i>
            <Icon size={22} />
          </i>
          <div>
            {label}
            <strong>{value}</strong>
          </div>
        </div>
      ))}
    </div>
  );
}
function Overview({ rows }: any) {
  const { data, wait } = useData('insights');
  const [days, period] = useState(7);
  const trend = data?.trend.slice(-days) || [];
  const max = Math.ceil(Math.max(4, ...trend.flatMap((d: any) => [d.logins, d.changes])) / 4) * 4;
  const years: any = {};
  for (const c of rows) for (const y of c.years || []) years[y.year] = (years[y.year] || 0) + y.total;
  const count = total(rows, 'students');
  const colors = ['#385ee0', '#13aa95', '#f0af3f', '#8964db', '#71849b'];
  let start = 0;
  const slices = Object.keys(years).map((year, i) => {
    const from = start;
    start += (100 * years[year]) / count;
    return { year, color: colors[i % 5], from, end: start };
  });
  return (
    <>
      <Heading title="Platform overview" sub="Enrollment, access and activity across all institutions.">
        {add}
      </Heading>
      <Stats
        items={[
          ['Institutions', fmt(rows.length), Landmark],
          ['Students', fmt(count), GraduationCap],
          ['Active staff', fmt(total(rows, 'staff')), Users],
          ['Departments', fmt(total(rows, 'departments')), Building2],
        ]}
      />
      <div className="split">
        <div className="box">
          <div className="flexline">
            <h2>Platform activity</h2>
            <select aria-label="Chart period" value={days} onChange={(e) => period(+e.target.value)}>
              <option value="7">Last 7 days</option>
              <option value="30">Last 30 days</option>
            </select>
          </div>
          {!data ? (
            wait
          ) : (
            <>
              <div className="legend">
                <span>
                  <em />
                  {total(trend, 'logins')} sign-ins
                </span>
                <span>
                  <em />
                  {total(trend, 'changes')} changes
                </span>
              </div>
              <div className="chart">
                {[0, 1, 2, 3, 4].map((n) => (
                  <span key={n} style={{ bottom: n * 25 + '%' }}>
                    {(n * max) / 4}
                  </span>
                ))}
                {trend.map((d: any, i: number) => (
                  <div key={d.day} title={d.day + ' · ' + d.logins + ' sign-ins · ' + d.changes + ' changes'}>
                    <b style={{ height: (d.logins / max) * 100 + '%' }} />
                    <b style={{ height: (d.changes / max) * 100 + '%' }} />
                    <small>{days === 7 || i % 5 === 0 ? d.day.slice(8) : ''}</small>
                  </div>
                ))}
              </div>
              <div className="bounds">
                {trend[0].day} — {trend[days - 1].day} · IST
              </div>
            </>
          )}
        </div>
        <div className="box">
          <h2>Students by year</h2>
          {count ? (
            <div className="distribution">
              <div
                className="ring"
                style={{
                  background:
                    'conic-gradient(' +
                    slices.map((s) => s.color + ' ' + s.from + '% ' + s.end + '%').join(',') +
                    ')',
                }}
              >
                <div>
                  <strong>{fmt(count)}</strong>Students
                </div>
              </div>
              <div>
                {slices.map((s) => (
                  <div key={s.year}>
                    <em style={{ background: s.color }} />
                    Year {s.year} <b>{fmt(years[s.year])}</b>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <p>No enrollment records yet.</p>
          )}
        </div>
      </div>
      <div className="box">
        <div className="flexline">
          <h2>Newest institutions</h2>
          <Link to={inst}>
            View all <ArrowRight size={15} />
          </Link>
        </div>
        <Listings rows={rows.slice(0, 5)} />
      </div>
      <div className="box">
        <div className="flexline">
          <h2>Recent sign-ins</h2>
          <Link to={log}>
            Activity log <ArrowRight size={15} />
          </Link>
        </div>
        {data && <Entries rows={data.recent} />}
      </div>
    </>
  );
}
function Badge({ c }: any) {
  return (
    <span
      className={
        'badge ' + (c.status === 'Expired' ? 'suspended' : c.status === 'Expiring soon' ? 'pending' : c.state)
      }
    >
      {c.status}
    </span>
  );
}
function Listings({ rows, billing }: any) {
  return (
    <div className="list">
      <div className="item labels">
        <span>Institution</span>
        <span>{billing ? 'Plan' : 'Students'}</span>
        <span>{billing ? 'Paid' : 'Staff'}</span>
        <span>{billing ? 'Expires (IST)' : 'Departments'}</span>
        <span>Status</span>
      </div>
      {rows.map((c: any) => (
        <Link key={c.id} className="item" to={inst + '/' + c.id + (billing ? '/billing' : '')}>
          <div className="identity">
            <i>
              <Landmark size={19} />
            </i>
            <div>
              <b>{c.name}</b>
              <small>
                {c.code} · {c.legacy ? 'Legacy' : c.plan}
                {c.cancel_request ? ' · Cancellation requested' : ''}
              </small>
            </div>
          </div>
          <span>{billing ? (c.legacy ? 'Legacy' : c.plan) : fmt(c.students)}</span>
          <span>{billing ? money(c.revenue) : fmt(c.staff)}</span>
          <span>{billing ? date(c.expires_at).split(',')[0] : fmt(c.departments)}</span>
          <Badge c={c} />
          <ChevronRight size={16} />
        </Link>
      ))}
      {!rows.length && <p>No institutions match this view.</p>}
    </div>
  );
}
function Directory({ data, billing }: any) {
  const [q, search] = useState(''),
    [status, set] = useState('');
  const rows = data.rows.filter(
    (c: any) =>
      (!status || c.status === status) &&
      [c.name, c.email, c.code, c.admins, c.representative]
        .join(' ')
        .toLowerCase()
        .includes(q.trim().toLowerCase()),
  );
  const keys = billing
    ? ['code', 'name', 'status', 'plan', 'expires_at', 'revenue', 'pending']
    : ['code', 'name', 'email', 'phone', 'status', 'students', 'staff', 'departments'];
  return (
    <>
      <Heading
        title={billing ? 'Subscriptions' : 'Institutions'}
        sub={
          billing
            ? 'Review test payments, renewals and access.'
            : 'Select an institution to manage its people, billing and access.'
        }
      >
        {!billing && add}
      </Heading>
      {billing && (
        <>
          <Stats
            items={[
              ['Test payments', money(total(data.rows, 'revenue')), CreditCard],
              ['Pending', money(total(data.rows, 'pending')), ClockIcon],
              [
                'Expiring soon',
                data.rows.filter((c: any) => c.status === 'Expiring soon').length,
                CalendarDays,
              ],
              ['Cancellation requests', data.rows.filter((c: any) => c.cancel_request).length, Activity],
            ]}
          />
          <p>
            {data.ready ? 'Test checkout enabled' : 'Test checkout and email setup incomplete'} ·{' '}
            {data.queue.pending} emails queued. CSV amounts in paise.
          </p>
        </>
      )}
      <div className="box">
        <div className="filters">
          <label>
            <Search size={17} />
            <input
              placeholder="Search institution, ID or email"
              value={q}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          <select aria-label="Status" onChange={(e) => set(e.target.value)}>
            <option value="">All statuses</option>
            {Array.from(new Set<string>(data.rows.map((c: any) => c.status))).map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          <button
            className="btn"
            onClick={() =>
              csv(billing ? 'subscriptions' : 'institutions', [
                keys,
                ...rows.map((c: any) => keys.map((k) => c[k])),
              ])
            }
          >
            <Download size={16} />
            Export CSV
          </button>
        </div>
        <Listings rows={rows} billing={billing} />
        <p>
          {rows.length} of {data.rows.length} institutions
        </p>
      </div>
    </>
  );
}

function Profile({ c, tab = 'profile' }: any) {
  const { data, wait } = useData('colleges/' + c.id);
  const base = inst + '/' + c.id;
  return (
    <>
      <Link to={inst}>
        <ArrowLeft size={16} />
        All institutions
      </Link>
      <Heading
        title={c.name}
        sub={c.code + ' · ' + (c.legacy ? 'Legacy' : c.plan) + ' · Registered ' + date(c.created_at)}
      >
        <Badge c={c} />
      </Heading>
      <Stats
        items={[
          ['Students', fmt(c.students), GraduationCap],
          ['Active students', fmt(c.enrolled), Users],
          ['Departments', fmt(c.departments), Building2],
          ['Synced in 7 days', fmt(c.synced), RefreshCw],
        ]}
      />
      <div className="tabs">
        {Object.entries({
          profile: 'Profile',
          people: 'People & departments',
          billing: 'Billing',
          manage: 'Manage access',
          ...(c.start_at || c.legacy ? { ranking: 'Top 100' } : {}),
        }).map(([key, title]) => (
          <Link key={key} className={key === tab ? 'on' : ''} to={base + '/' + key}>
            {title}
          </Link>
        ))}
        <Link to={log + '?college=' + c.id + '&view=all'}>Activity log ↗</Link>
      </div>
      {!data ? (
        wait
      ) : tab === 'manage' ? (
        <div className="ct">
          <Billing id={c.id} />
        </div>
      ) : tab === 'ranking' ? (
        <div className="ct">
          <Top id={c.id} />
        </div>
      ) : tab === 'billing' ? (
        <>
          <Info
            title="Subscription"
            fields={{
              Plan: c.legacy ? 'Legacy' : c.plan,
              'Subscription ID': c.subscription_id,
              Started: date(c.start_at),
              Expires: date(c.expires_at),
              'Last renewal': date(c.renewed_at),
              'Cancellation request': c.cancel_request,
            }}
          />
          <div className="ct">
            <History c={data} />
          </div>
        </>
      ) : tab === 'people' ? (
        <div className="split">
          <div className="box">
            <h2>College administrators</h2>
            {data.people?.map((p: any) => (
              <div className="row" key={p.email}>
                <b>{p.name}</b> · {p.is_active ? 'Active' : 'Inactive'}
                <p>{p.email}</p>Last sign-in · {date(p.last_login_at)}
              </div>
            ))}
            {!data.people?.length && <p>No administrators yet.</p>}
            <Link to={base + '/manage'}>Manage access →</Link>
          </div>
          <div className="box">
            <h2>Departments</h2>
            {data.units?.map((u: any) => (
              <div className="row" key={u.code}>
                <b>{u.name}</b> · {u.code}
                <p>{u.students} students</p>
              </div>
            ))}
            {!data.units?.length && <p>No departments yet.</p>}
          </div>
        </div>
      ) : (
        <div className="split">
          <Info
            title="Institution details"
            fields={{
              'Official email': c.email,
              Phone: c.phone,
              Website: c.website,
              Address: c.address,
              Representative: c.representative,
              Designation: c.designation,
            }}
          />
          <Info
            title="Account"
            fields={{
              'Institution ID': c.code,
              Status: c.status,
              'Last sign-in': date(c.last_seen),
              'Active staff': c.staff,
              'Email verification': c.verified ? 'Verified' : c.legacy ? 'Legacy' : 'Pending',
              'Plan expiry': date(c.expires_at),
            }}
          />
        </div>
      )}
    </>
  );
}
function Info({ title, fields }: any) {
  return (
    <div className="box">
      <h2>{title}</h2>
      {Object.entries(fields).map(([k, v]: any) => (
        <div className="pair" key={k}>
          <span>{k}</span>
          <b>{v ?? '—'}</b>
        </div>
      ))}
    </div>
  );
}
function Entries({ rows }: any) {
  return (
    <div className="list">
      {rows.map((r: any) => (
        <Link key={r.id} className="item entry" to={log + '/' + r.id + location.search}>
          <div className="identity">
            <div className="avatar">{(r.actor_name || r.actor || 'CT').slice(0, 2).toUpperCase()}</div>
            <div>
              <b>{r.actor_name || r.actor || 'System'}</b>
              <small>{r.actor_name ? r.actor : r.actor_role?.replace('_', ' ')}</small>
            </div>
          </div>
          <div>
            {r.institution || 'Platform'}
            <small>{r.actor_name && r.actor_role?.replace('_', ' ')}</small>
          </div>
          <div>{date(r.created_at)}</div>
          <div>
            <b>
              {r.kind === 'login' && r.actions != null && r.action !== 'Creator login'
                ? r.edits + ' changes'
                : r.action}
            </b>
            <small>
              {r.kind === 'login' && r.actions != null && r.action !== 'Creator login'
                ? r.actions + ' recorded events'
                : r.target}
            </small>
          </div>
          <ChevronRight size={16} />
        </Link>
      ))}
      {!rows.length && <p>No matching activity recorded.</p>}
    </div>
  );
}
function Pager({ offset, total, size, go }: any) {
  return (
    <div className="flexline">
      <p>
        {total ? offset + 1 : 0}–{Math.min(offset + size, total)} of {total}
      </p>
      <div className="filters">
        <button className="btn" disabled={!offset} onClick={() => go(offset - size)}>
          Previous
        </button>
        <button className="btn" disabled={offset + size >= total} onClick={() => go(offset + size)}>
          Next
        </button>
      </div>
    </div>
  );
}
function Audit({ rows }: any) {
  const [params, set] = useSearchParams();
  const view = params.get('view') || 'sessions';
  const [term, type] = useState(params.get('q') || '');
  function change(k: string, v: string) {
    const next = new URLSearchParams(params);
    next.delete('offset');
    if (v) next.set(k, v);
    else next.delete(k);
    set(next, { replace: true });
  }
  useEffect(() => {
    const timer = setTimeout(() => {
      if (term !== (params.get('q') || '')) change('q', term);
    }, 300);
    return () => clearTimeout(timer);
  }, [term, params]);
  const { data, wait } = useData(
    'activity?view=' + view + '&' + new URLSearchParams([...params].filter(([k]) => k !== 'view')),
  );
  return (
    <>
      <Heading
        title="Activity log"
        sub="Select a sign-in to see the actions and changes recorded during that session."
      />
      <div className="tabs">
        {Object.entries({ sessions: 'Sign-ins', changes: 'Changes', all: 'All events' }).map(([k, v]) => (
          <button key={k} className={view === k ? 'on' : ''} onClick={() => change('view', k)}>
            {v}
          </button>
        ))}
      </div>
      <div className="box">
        <div className="filters">
          <label>
            <Search size={16} />
            <input
              placeholder="Search name, email or event"
              value={term}
              onChange={(e) => type(e.target.value)}
            />
          </label>
          {Object.entries({
            college: [['', 'All institutions'], ...rows.map((r: any) => [r.id, r.name])],
            role: [
              ['', 'All roles'],
              ...['SUPER_ADMIN', 'ADMIN', 'HOD', 'PROCTOR', 'PLACEMENT', 'STUDENT'].map((r) => [
                r,
                r.replace('_', ' '),
              ]),
            ],
            days: [
              ['', 'All time'],
              ...[1, 7, 30, 90].map((n) => [n, n === 1 ? 'Last 24 hours' : 'Last ' + n + ' days']),
            ],
          }).map(([k, opts]) => (
            <select
              key={k}
              aria-label={k}
              value={params.get(k) || ''}
              onChange={(e) => change(k, e.target.value)}
            >
              {opts.map(([v, t]) => (
                <option key={v} value={v}>
                  {t}
                </option>
              ))}
            </select>
          ))}
        </div>
        {data ? (
          <>
            <Entries rows={data.rows} />
            <Pager
              offset={Number(params.get('offset'))}
              size={30}
              total={data.total}
              go={(n: number) => change('offset', String(n))}
            />
          </>
        ) : (
          wait
        )}
      </div>
    </>
  );
}
function Session({ id }: any) {
  const [offset, go] = useState(0);
  const { data, wait } = useData('activity/' + id + '?offset=' + offset);
  if (!data) return wait;
  const r = data.entry;
  return (
    <>
      <Link to={log + location.search}>
        <ArrowLeft size={16} />
        Activity log
      </Link>
      <Heading
        title={r.actor_name || r.actor || 'System'}
        sub={[r.actor_name && r.actor, r.actor_role?.replace('_', ' '), r.institution || 'Platform']
          .filter(Boolean)
          .join(' · ')}
      />
      <div className="box">
        <h2>Activity timeline</h2>
        {r.action === 'Creator login' || (!r.login_id && r.kind !== 'login') ? (
          <p>No linked session is available for this entry.</p>
        ) : data.total === 1 ? (
          <p>No further actions recorded for this session.</p>
        ) : null}
        {r.login_id && (
          <p>
            Selected event · {r.action} · {r.target} · {date(r.created_at)}
          </p>
        )}
        {data.rows.map((e: any) => (
          <article className="event" key={e.id}>
            <small>
              {date(e.created_at)} · {e.institution || 'Platform'}
            </small>
            <h3>
              {e.action} {e.target && ' · ' + e.target}
            </h3>
            {e.reason && <p>{e.reason}</p>}
            {Object.entries(e.changes || {}).map(([key, pair]: any) => (
              <div className="diff" key={key}>
                <b>{key.replaceAll('_', ' ')}</b>
                <span>{String(pair[0] ?? '—')}</span> → <span>{String(pair[1] ?? '—')}</span>
              </div>
            ))}
          </article>
        ))}
        {data.total > 50 && <Pager offset={offset} total={data.total} size={50} go={go} />}
      </div>
    </>
  );
}
export function CollegeOffice() {
  const { institution, logout, user } = useAuthStore();
  const { pathname } = useLocation();
  const pages: any[] = [
    ['/admin', 'Overview', LayoutDashboard],
    ['/admin/dept', 'Departments', Landmark],
    ['/admin/users', 'Accounts', Users],
    ['/subscription', 'Subscription', CreditCard],
  ];
  return (
    <div className="ops">
      <aside>
        <Link className="brand" to="/admin">
          <img alt="" src="/compass.svg" />
          CodeTrack
        </Link>
        <div className="over">College administration</div>
        <nav>
          {pages.map(([path, title, Icon]) => (
            <Link key={path} to={path} className={pathname === path ? 'selected' : ''}>
              <Icon size={19} />
              {title}
            </Link>
          ))}
        </nav>
        <footer>
          <ShieldCheck size={19} />
          College Admin
          <button
            title="Sign out"
            onClick={async () => {
              await logout();
              location.assign('/login');
            }}
          >
            <LogOut size={17} />
          </button>
        </footer>
      </aside>
      <div className="workspace">
        <div className="bar">
          <Landmark size={18} />
          <b>{institution?.name}</b>
          <time>{institution?.code}</time>
          {user?.email}
        </div>
        <main key={pathname}>
          <OfficePage page={pathname} />
        </main>
      </div>
    </div>
  );
}
function OfficePage({ page }: any) {
  const { data, wait, reload } = useData('office');
  const [action, set] = useState(''),
    [target, pick] = useState<any>(),
    [role, choose] = useState('HOD'),
    [query, search] = useState(''),
    [message, notify] = useState(''),
    [send, byMail] = useState(true);
  if (!data) return wait;
  const { people, departments, mailReady } = data;
  const heads = (d: any) =>
    people.filter((p: any) => p.role === 'HOD' && p.department_id === d.id && p.is_active);
  const vacant = departments.filter((d: any) => !heads(d).length);
  const active = (role: string) => people.filter((p: any) => p.role === role && p.is_active).length;
  const start = (key: string, p?: any) => {
    notify('');
    pick(p);
    set(key);
    window.scrollTo(0, 0);
  };
  const titles: any = {
    create: 'Create staff account',
    department: 'Create department',
    assign: 'Assign department',
    terminate: 'Terminate access',
    resend: 'Resend invitation',
  };
  const submit = async (d: any) => {
    await api('office', { ...d, action, email: target?.email || d.email });
    notify(
      action === 'resend' || (action === 'create' && !d.pass)
        ? 'Invitation queued for email delivery.'
        : action === 'terminate'
          ? 'Access terminated. Existing sessions are invalid.'
          : 'Saved successfully.',
    );
    set('');
    pick(undefined);
    reload();
  };
  const home = page === '/admin',
    dept = page === '/admin/dept';
  const rows = people.filter((p: any) =>
    [p.name, p.email, p.department, p.role].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <>
      <Heading
        title={home ? 'College administration' : dept ? 'Departments' : 'Account management'}
        sub={
          home
            ? 'Set up departments, appoint heads and manage staff access.'
            : dept
              ? 'Each HOD manages students in their assigned department.'
              : 'Manage staff and revoke college logins.'
        }
      >
        <button className="btn gold" onClick={() => start(dept ? 'department' : 'create')}>
          <Plus size={16} />
          {dept ? 'Add department' : 'Add staff'}
        </button>
      </Heading>
      {home && (
        <Stats
          items={[
            ['Departments', departments.length, Landmark],
            ['Active HODs', active('HOD'), Users],
            ['Placement team', active('PLACEMENT'), GraduationCap],
            ['Waiting for setup', people.filter((p: any) => p.pending).length, ClockIcon],
          ]}
        />
      )}
      {message && <b role="status">{message}</b>}
      {action && (
        <div className="ct">
          <section>
            <div className="line">
              <h2>{titles[action]}</h2>
              <button onClick={() => start('')}>Close</button>
            </div>
            {target && (
              <p>
                {target.name} · {target.email}
              </p>
            )}
            {action === 'terminate' && (
              <p>
                Revokes this college login and its sessions. Records are retained. Enter the exact email for
                any college account, including a student login.
              </p>
            )}
            <Form key={action + target?.id} submit={submit} label={titles[action]}>
              {action === 'department' && (
                <>
                  <Field name="name" label="Department name" maxLength={100} />
                  <Field name="code" label="Department code" maxLength={10} />
                </>
              )}
              {action === 'create' && (
                <>
                  <Field name="name" label="Full name" />
                  <Field type="email" name="email" label="Work email" />
                  <label>
                    Role
                    <select name="role" value={role} onChange={(e) => choose(e.target.value)}>
                      <option value="HOD">Head of Department</option>
                      <option value="PLACEMENT">Placement team</option>
                      <option value="PROCTOR">Faculty proctor</option>
                    </select>
                  </label>
                  {mailReady ? (
                    <label>
                      Setup method
                      <select
                        onChange={(e) => byMail(e.target.value === 'mail')}
                        value={send ? 'mail' : 'manual'}
                      >
                        <option value="mail">Email a secure invitation</option>
                        <option value="manual">Set a password</option>
                      </select>
                    </label>
                  ) : (
                    <p>
                      Email delivery is not configured. Share credentials privately with the account holder.
                    </p>
                  )}
                  {(!send || !mailReady) && (
                    <Field
                      name="pass"
                      type="password"
                      label="Unique password (14+ characters)"
                      minLength={14}
                      autoComplete="new-password"
                    />
                  )}
                  <p>
                    {role === 'PROCTOR'
                      ? 'Supports students in the assigned department.'
                      : role === 'HOD'
                        ? 'Manages department rosters and proctors.'
                        : 'Views college-wide performance and exports reports by department and year.'}
                  </p>
                </>
              )}
              {(action === 'assign' || (action === 'create' && role !== 'PLACEMENT')) && (
                <label>
                  Department
                  <select required name="department" defaultValue={target?.department_id || ''}>
                    <option value="">Choose a department</option>
                    {departments.map((d: any) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                  {!departments.length && <Link to="/admin/dept">Create a department first →</Link>}
                </label>
              )}
              {action === 'terminate' && (
                <>
                  {!target && <Field name="email" type="email" label="Account email" />}
                  <Field name="reason" label="Reason for termination" />
                </>
              )}
            </Form>
          </section>
        </div>
      )}
      {home ? (
        <div className="split">
          <div className="box">
            <div className="flexline">
              <h2>Departments without an active HOD</h2>
              <Link to="/admin/dept">Departments →</Link>
            </div>
            {vacant.map((d: any) => (
              <div className="row" key={d.id}>
                <b>{d.code}</b> · {d.name}
              </div>
            ))}
            {!departments.length ? (
              <p>Create your first department to assign a head.</p>
            ) : (
              !vacant.length && <p>All departments have an active head.</p>
            )}
          </div>
          <div className="box">
            <h2>Access management</h2>
            <div className="row">
              <Link to="/admin/users">Manage accounts →</Link>
              <p>Assign HODs and revoke access.</p>
            </div>
            <div className="row">
              <button
                onClick={() => {
                  choose('PLACEMENT');
                  start('create');
                }}
              >
                Add placement officer →
              </button>
              <p>College, department and year reports</p>
            </div>
          </div>
        </div>
      ) : dept ? (
        <div className="box">
          <h2>Department directory</h2>
          {departments.map((d: any) => (
            <div key={d.id} className="pair">
              <b>
                {d.code} · {d.name}
              </b>
              <span>
                {heads(d)
                  .map((p: any) => p.name)
                  .join(', ') || 'No active HOD'}
              </span>
            </div>
          ))}
          {!departments.length && <p>No departments yet.</p>}
          <Link to="/admin/users">Manage HOD assignments →</Link>
        </div>
      ) : (
        <div className="box">
          <div className="filters">
            <label>
              <Search size={16} />
              <input
                placeholder="Search staff, role or department"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
            </label>
            <button className="btn" onClick={() => start('terminate')}>
              Revoke by email
            </button>
          </div>
          {rows.map((p: any) => (
            <div className="row flexline" key={p.id}>
              <div>
                <b>{p.name}</b> · {p.role} {p.department} <small>{p.email}</small>
              </div>
              <span className={'badge ' + (p.is_active ? 'enabled' : p.pending ? 'pending' : 'cancelled')}>
                {p.is_active ? 'Active' : p.pending ? 'Invited' : 'Inactive'}
              </span>
              <div className="filters">
                {p.pending && mailReady && ['PLACEMENT', 'HOD', 'PROCTOR'].includes(p.role) && (
                  <button onClick={() => start('resend', p)}>Resend</button>
                )}
                {p.role === 'HOD' && (p.is_active || p.pending) && (
                  <button onClick={() => start('assign', p)}>Assign department</button>
                )}
                {p.id !== data.self && (p.is_active || p.pending) && (
                  <button style={{ color: '#ae2542' }} onClick={() => start('terminate', p)}>
                    Terminate
                  </button>
                )}
              </div>
            </div>
          ))}
          {!rows.length && <p>No matching staff.</p>}
        </div>
      )}
    </>
  );
}

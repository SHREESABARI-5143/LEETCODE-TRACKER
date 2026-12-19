import { flushSync } from "react-dom";
import { useUIStore } from "../../store/uiStore";
import { useState, useEffect, useMemo } from "react";
import {
  Download,
  Printer,
  ChevronRight,
  Users,
  Activity,
  GraduationCap,
  UserMinus,
  Target,
  Building2,
} from "lucide-react";
import {
  AreaChart,
  Area,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  CartesianGrid,
} from "recharts";
import { reportsApi } from "../../api/client";
import { useAuthStore } from "../../store/authStore";
import {
  activity,
  dates,
  shift,
  groups,
  summary,
  type Report,
  type Row,
} from "./reportData";
import "./reports.css";

export default function Reports() {
  const user = useAuthStore((s) => s.user);
  const [data, set] = useState<Report>();
  const [attempt, retry] = useState(0);
  const [error, fail] = useState(false);
  useEffect(() => {
    let live = true;
    fail(false);
    set(undefined);
    reportsApi
      .dashboard()
      .then((r) => {
        if (live) {
          if (r.data?.students) set(r.data);
          else fail(true);
        }
      })
      .catch(() => {
        if (live) fail(true);
      });
    return () => {
      live = false;
    };
  }, [attempt, user?.id, user?.role]);
  if (error)
    return (
      <button onClick={() => retry(attempt + 1)}>
        Could not load reports. Try again
      </button>
    );
  return data ? (
    <Dashboard data={data} role={user!.role} />
  ) : (
    <p role="status">Loading student reports…</p>
  );
}
const fmt = (x: unknown) =>
  typeof x === "number" ? x.toLocaleString("en-US") : String(x ?? "—");
const studentInfo = (r: Row) => ({
  Student: r.name,
  Roll: r.roll,
  Department: r.code,
  Year: r.year,
  Section: r.section,
  Proctor: r.proctor || "Unassigned",
  "New solves": r.gain,
  "Lifetime solves": r.total,
  "Active days": r.values.filter((n) => Number(n) > 0).length,
  Sync: r.sync,
  History: r.complete ? "Complete" : "Partial or missing",
});
function Dashboard({ data, role }: { data: Report; role: string }) {
  const { today, students, departments } = data;
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    const mobile = window.matchMedia("(max-width: 760px)");
    const collapse = () => {
      if (mobile.matches) useUIStore.getState().setSidebar(true);
    };
    const before = () => flushSync(() => setPrinting(true));
    const after = () => setPrinting(false);
    collapse();
    mobile.addEventListener("change", collapse);
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      mobile.removeEventListener("change", collapse);
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, []);
  const global = role === "admin" || role === "placement";
  const [dept, setDepartment] = useState(""),
    [year, setYear] = useState(""),
    [pid, setProctor] = useState(""),
    [section, setSection] = useState("");
  const [start, setStart] = useState(shift(today, -6)),
    [end, setEnd] = useState(today);
  const [tab, setTab] = useState<"dept" | "year" | "pid">(
    global ? "dept" : "year",
  );
  const [query, setQuery] = useState(""),
    [search, setSearch] = useState(""),
    [filter, setFilter] = useState("All"),
    [limit, setLimit] = useState(15);
  const [message, setMessage] = useState("");
  const days = useMemo(() => dates(start, end), [start, end]);
  const base = students.filter(
    (r) => !dept || String(r.dept ?? "none") === dept,
  );
  const byYear = base.filter((r) => !year || String(r.year) === year);
  const bySection = byYear.filter((r) => !section || r.section === section);
  const proctors = new Map(
    bySection.map((r) => [String(r.pid ?? "none"), r.proctor || "Unassigned"]),
  );
  const rows = useMemo(
    () =>
      students
        .filter(
          (r) =>
            (!dept || String(r.dept ?? "none") === dept) &&
            (!year || String(r.year) === year) &&
            (!section || r.section === section) &&
            (!pid || String(r.pid ?? "none") === pid),
        )
        .map((s) => activity(s, days, today)),
    [students, dept, year, section, pid, days, today],
  );
  const totals = summary(rows);
  const trend = days.map((day, i) => {
    const known = rows.filter((r) => r.values[i] != null);
    return {
      day: day.slice(5),
      date: day,
      Active: known.length
        ? known.filter((r) => Number(r.values[i]) > 0).length
        : null,
      Observed: known.length,
    };
  });
  const grouped = groups(rows, tab).filter((g) =>
    [
      g.label,
      tab === "dept" && departments.find((d) => String(d.id) === g.id)?.code,
    ]
      .join(" ")
      .toLowerCase()
      .includes(query.toLowerCase()),
  );
  function clear() {
    setSearch("");
    setQuery("");
    setFilter("All");
    setLimit(15);
  }
  function chooseDept(x: string) {
    setDepartment(x);
    setYear("");
    setSection("");
    setProctor("");
    clear();
    setTab(x ? "year" : "dept");
  }
  function drill(id: string) {
    clear();
    if (tab === "dept") chooseDept(id);
    else if (tab === "year") {
      setYear(id);
      setSection("");
      setProctor("");
      setTab("pid");
    } else {
      setProctor(id);
      document.getElementById("roster")?.scrollIntoView();
    }
  }
  const checks: Record<string, (r: Row) => boolean> = {
    All: () => true,
    Active: (r) => Number(r.gain) > 0,
    "Unknown activity": (r) => !r.complete && !r.gain,
    Inactive: (r) => r.complete && r.gain === 0,
    "Missing days": (r) => !r.complete,
    "Zero lifetime": (r) => r.total === 0 && r.sync === "Success",
    Failed: (r) => r.sync === "Failed",
    Pending: (r) => r.sync === "Pending",
  };
  const list = rows
    .filter(
      (r) =>
        checks[filter](r) &&
        [r.roll, r.name, r.proctor, r.code]
          .join(" ")
          .toLowerCase()
          .includes(search.toLowerCase()),
    )
    .sort((a, b) => (b.gain ?? -1) - (a.gain ?? -1));
  const scope = [
    departments.find((d) => String(d.id) === dept)?.name ||
      (dept
        ? "Unassigned"
        : global
          ? "All departments"
          : base[0]?.department || "My department"),
    year && "Year " + year,
    section && "Section " + section,
    role === "proctor" ? "My students" : proctors.get(pid),
  ]
    .filter(Boolean)
    .join(" · ");
  async function excel(split = false, onlyMatches = false) {
    try {
      setMessage("");
      const x = await import("xlsx"),
        book = x.utils.book_new();
      function add(name: string, records: object[]) {
        if (!records.length) return;
        const sheet = x.utils.json_to_sheet(records);
        sheet["!cols"] = Object.keys(records[0]).map((k) => ({
          wch: Math.max(k.length + 4, 22),
        }));
        sheet["!autofilter"] = { ref: sheet["!ref"]! };
        x.utils.book_append_sheet(book, sheet, name);
      }
      if (onlyMatches) {
        add(
          "Students",
          list.map((r) => ({ ...studentInfo(r), From: start, Through: end })),
        );
        x.writeFile(book, "Student-progress-" + end + ".xlsx");
        return;
      }
      add("Overview", [{ Scope: scope, From: start, Through: end, ...totals }]);
      add("Daily", trend);
      for (const key of ["dept", "year", "pid"] as const)
        add(
          { dept: "Departments", year: "Years", pid: "Proctors" }[key],
          groups(rows, key),
        );
      add("Students", rows.map(studentInfo));
      if (list.length !== rows.length)
        add("Selected students", list.map(studentInfo));
      if (split)
        for (const g of groups(rows, "pid"))
          add(
            "Proctor " + g.id,
            rows
              .filter((r) => String(r.pid ?? "none") === g.id)
              .map(studentInfo),
          );
      x.writeFile(book, "CodeTrack-" + start + "-" + end + ".xlsx");
    } catch {
      setMessage("Excel export failed. Please retry.");
    }
  }
  const metrics = [
    [
      Building2,
      "Departments",
      new Set(rows.map((r) => r.dept).filter(Boolean)).size,
      "Represented in selection",
    ],
    [
      GraduationCap,
      "Proctors",
      new Set(rows.map((r) => r.pid).filter(Boolean)).size,
      "With assigned students",
    ],
    [Users, "Total students", rows.length, "Selected roster"],
    [Activity, "Active students", totals.Active, "At least one new solve"],
    [UserMinus, "Inactive students", totals.Inactive, "No new solves"],
    [Target, "Participation rate", totals.Participation, "Active ÷ enrolled"],
  ] as const;
  return (
    <div className="rpt">
      <header>
        <div>
          <small>
            CODETRACK &nbsp; / &nbsp;{" "}
            {global ? "INSTITUTION" : role === "hod" ? "DEPARTMENT" : "PROCTOR"}
          </small>
          <h1>Reports &amp; analytics</h1>
          <p>
            {scope} · {start} to {end} UTC
          </p>
        </div>
        <nav>
          <button onClick={() => window.print()}>
            <Printer />
            Print / PDF
          </button>
          <button disabled={!rows.length} onClick={() => excel(true)}>
            Proctor sheets
          </button>
          <button
            className="gold"
            disabled={!rows.length}
            onClick={() => excel()}
          >
            <Download />
            Export Excel
          </button>
        </nav>
      </header>
      {message && <p role="alert">{message}</p>}
      <nav className="box controls">
        {global && (
          <select
            aria-label="Department"
            value={dept}
            onChange={(e) => chooseDept(e.target.value)}
          >
            <option value="">All departments</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.code} · {d.name}
              </option>
            ))}
            {students.some((s) => !s.dept) && (
              <option value="none">Unassigned</option>
            )}
          </select>
        )}
        <select
          aria-label="Year"
          value={year}
          onChange={(e) => {
            setYear(e.target.value);
            setSection("");
            setProctor("");
            clear();
          }}
        >
          <option value="">All years</option>
          {[...new Set(base.map((r) => r.year))].sort().map((y) => (
            <option key={y} value={y}>
              Year {y}
            </option>
          ))}
        </select>
        <select
          aria-label="Section"
          value={section}
          onChange={(e) => {
            setSection(e.target.value);
            setProctor("");
            clear();
          }}
        >
          <option value="">All sections</option>
          {[...new Set(byYear.map((r) => r.section))].sort().map((s) => (
            <option key={s} value={s}>
              Section {s}
            </option>
          ))}
        </select>
        {role !== "proctor" && (
          <select
            aria-label="Proctor"
            value={pid}
            onChange={(e) => {
              setProctor(e.target.value);
              clear();
            }}
          >
            <option value="">All proctors</option>
            {[...proctors].map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        )}
        <nav>
          {[1, 7, 15, 30].map((n) => (
            <button
              key={n}
              aria-pressed={days.length === n && end === today}
              onClick={() => {
                setStart(shift(today, 1 - n));
                setEnd(today);
              }}
            >
              {n === 1 ? "Today" : n + "D"}
            </button>
          ))}
        </nav>
        <input
          type="date"
          aria-label="From"
          min={shift(today, -89)}
          max={end}
          value={start}
          onChange={(e) => {
            if (e.target.value && e.target.validity.valid)
              setStart(e.target.value);
          }}
        />{" "}
        –{" "}
        <input
          type="date"
          aria-label="Through"
          min={start}
          max={today}
          value={end}
          onChange={(e) => {
            if (e.target.value && e.target.validity.valid)
              setEnd(e.target.value);
          }}
        />
        <button
          onClick={() => {
            chooseDept("");
            if (!global) setTab("year");
            setStart(shift(today, -6));
            setEnd(today);
          }}
        >
          Reset
        </button>
      </nav>
      {!rows.length ? (
        <section className="box">No students in this selection.</section>
      ) : (
        <>
          <div className="metrics">
            {metrics.map(([Icon, label, value, note]) => (
              <article className="box" key={label}>
                <Icon />
                {label}
                <strong>{fmt(value)}</strong>
                <p>{note}</p>
              </article>
            ))}
          </div>
          <div className="plots">
            <section className="box">
              <header>
                <h2>Daily participation</h2>
                <p>Active students · {days.length} days</p>
              </header>
              <ResponsiveContainer width="100%" height={198}>
                <AreaChart data={trend} margin={{ right: 16, top: 14 }}>
                  <defs>
                    <linearGradient id="amberFill" x2="0" y2="1">
                      <stop stopColor="#e8ae42" stopOpacity=".4" />
                      <stop
                        offset="100%"
                        stopColor="#e8ae42"
                        stopOpacity=".02"
                      />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} strokeDasharray="4 4" />
                  <XAxis dataKey="day" minTickGap={24} />
                  <YAxis allowDecimals={false} width={46} />
                  <Tooltip />
                  <Area
                    dataKey="Active"
                    stroke="#bd790c"
                    strokeWidth={3}
                    fill="url(#amberFill)"
                    dot={{ r: 2 }}
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
              <div className="heat">
                {trend.map((t) => (
                  <i
                    key={t.date}
                    title={
                      t.date +
                      " · " +
                      fmt(t.Active) +
                      " active · " +
                      t.Observed +
                      " observed"
                    }
                    style={{
                      background:
                        t.Active == null
                          ? "#e2e8f0"
                          : "rgba(13,148,136," +
                            (0.12 +
                              (0.88 * t.Active) /
                                Math.max(
                                  1,
                                  ...trend.map((v) => v.Active || 0),
                                )) +
                            ")",
                    }}
                  />
                ))}
              </div>
              <p>
                Active = at least one new solve.{" "}
                {rows.filter(checks["Missing days"]).length} students have
                missing days. Grey indicates no usable data.
              </p>
            </section>
            <section className="box">
              <h2>Students requiring attention</h2>
              <p>Select a group to review the students below.</p>
              <div className="follow">
                {["Inactive", "Unknown activity", "Failed", "Pending"].map(
                  (key, i) => {
                    const count = rows.filter(checks[key]).length;
                    return (
                      <button
                        key={key}
                        disabled={!count}
                        onClick={() => {
                          clear();
                          setFilter(key);
                          document.getElementById("roster")?.scrollIntoView();
                        }}
                      >
                        {
                          [
                            "Inactive",
                            "Insufficient history",
                            "Sync failed",
                            "Sync pending",
                          ][i]
                        }
                        <b>{count}</b>
                        <ChevronRight />
                      </button>
                    );
                  },
                )}
              </div>
              <p>Sync issues may overlap with activity groups.</p>
            </section>
          </div>
          <section className="box">
            <header>
              <h2>Performance comparison</h2>
              <nav>
                {(["dept", "year", "pid"] as const).map((k) => (
                  <button
                    key={k}
                    aria-pressed={tab === k}
                    onClick={() => {
                      setTab(k);
                      setQuery("");
                    }}
                  >
                    {{ dept: "Departments", year: "Years", pid: "Proctors" }[k]}
                  </button>
                ))}
                <input
                  aria-label="Search groups"
                  placeholder="Search groups"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </nav>
            </header>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Group</th>
                    {Object.keys(totals).map((k) => (
                      <th key={k}>{k}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {grouped.map(({ id, label, ...stats }) => (
                    <tr key={id}>
                      <td>
                        <button onClick={() => drill(id)}>
                          {label}
                          <ChevronRight />
                        </button>
                      </td>
                      {Object.entries(stats).map(([k, v]) => (
                        <td key={k}>
                          {k === "Participation" && (
                            <meter
                              min={0}
                              max={100}
                              value={parseFloat(String(v))}
                            />
                          )}{" "}
                          {fmt(v)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!grouped.length && <p>No matching groups.</p>}
          </section>
          <section id="roster" className="box">
            <header>
              <h2>Student progress · {list.length}</h2>
              <nav>
                <button
                  disabled={!list.length}
                  onClick={() => excel(false, true)}
                >
                  <Download />
                  Export these students
                </button>
                <select
                  aria-label="Activity"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                >
                  {Object.keys(checks).map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
                <input
                  aria-label="Search students"
                  placeholder="Name, roll or proctor"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </nav>
            </header>
            <p>
              Highest gains first · Inactive requires complete coverage ·{" "}
              {filter} {search}
            </p>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    {Object.keys(studentInfo(rows[0])).map((k) => (
                      <th key={k}>{k}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {list.slice(0, printing ? list.length : limit).map((r) => (
                    <tr key={r.id}>
                      {Object.values(studentInfo(r)).map((v, j) => (
                        <td key={j}>{fmt(v)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {list.length > limit && (
              <button onClick={() => setLimit(limit + 30)}>Show more</button>
            )}
          </section>
          <p>
            Growth compares equal periods for students with full coverage in
            both. A dash indicates missing data or a zero baseline. Activity
            uses changes between consecutive UTC snapshots and today’s synced
            daily count. Missing days are excluded. Enrollment, assignments,
            sync and lifetime statistics reflect current records. Excel includes
            the scoped roster and a separate sheet for matching students when
            narrowed.
          </p>
        </>
      )}
    </div>
  );
}

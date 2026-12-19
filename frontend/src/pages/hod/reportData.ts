export type Student = {
  id: number;
  name: string;
  roll: string;
  year: number;
  section: string;
  dept: number | null;
  code: string;
  department: string;
  pid: number | null;
  proctor: string;
  sync: string;
  total: number | null;
  easy: number;
  medium: number;
  hard: number;
  rating: number | null;
  contests: number;
  daily: number | null;
  history: Record<string, number> | null;
};
export type Report = {
  today: string;
  students: Student[];
  departments: { id: number; name: string; code: string }[];
};
export const shift = (date: string, n: number) =>
  new Date(Date.parse(date) + n * 86400000).toISOString().slice(0, 10);
export const dates = (start: string, end: string) =>
  Array.from(
    { length: 1 + (Date.parse(end) - Date.parse(start)) / 86400000 },
    (_, i) => shift(start, i),
  );
export function activity(s: Student, days: string[], today: string) {
  const values = days.map((day) => {
    if (day === today && s.daily != null) return Math.max(0, s.daily);
    const before = s.history?.[shift(day, -1)],
      after = s.history?.[day];
    return before == null || after == null || after < before
      ? null
      : after - before;
  });
  // Compare only students observed on every day of both intervals.
  const priorEnd = shift(days[0], -1);
  const priorStart = shift(priorEnd, -days.length);
  const priorTotal = s.history?.[priorEnd];
  const baseline = s.history?.[priorStart];
  const previous =
    priorTotal != null &&
    baseline != null &&
    priorTotal >= baseline &&
    days.every((day) => {
      const prior = shift(day, -days.length);
      const after = s.history?.[prior],
        before = s.history?.[shift(prior, -1)];
      return after != null && before != null && after >= before;
    })
      ? priorTotal - baseline
      : null;
  const known = values.filter((n): n is number => n != null);
  return {
    ...s,
    values,
    previous,
    gain: known.length ? known.reduce((a, b) => a + b, 0) : null,
    complete: known.length === days.length,
  };
}
export type Row = ReturnType<typeof activity>;
export const sum = (
  rows: Row[],
  key: "easy" | "medium" | "hard" | "total" | "gain",
) => rows.reduce((a, s) => a + (s[key] ?? 0), 0);
export const pct = (n: number, d: number) =>
  d ? ((100 * n) / d).toFixed(1) + "%" : "—";
export function summary(rows: Row[]) {
  const synced = rows.filter((s) => s.sync === "Success" && s.total != null);
  const active = rows.filter((s) => Number(s.gain) > 0).length;
  const comparable = rows.filter((r) => r.complete && r.previous != null);
  const prior = comparable.reduce((n, r) => n + Number(r.previous), 0);
  const rated = rows.filter((s) => Number(s.rating) > 0);
  return {
    Students: rows.length,
    Active: active,
    Participation: pct(active, rows.length),
    "New solves": rows.some((s) => s.gain != null) ? sum(rows, "gain") : null,
    Growth: prior ? pct(sum(comparable, "gain") - prior, prior) : "—",
    "Compared students": comparable.length,
    "Lifetime solves": sum(rows, "total"),
    "Avg synced": synced.length
      ? Math.round(sum(synced, "total") / synced.length)
      : null,
    "Sync success": pct(
      rows.filter((s) => s.sync === "Success").length,
      rows.length,
    ),
    "Contest entrants": rows.filter((s) => s.contests > 0).length,
    "Avg rating": rated.length
      ? Math.round(
          rated.reduce((a, r) => a + Number(r.rating), 0) / rated.length,
        )
      : null,
    "Incomplete history": rows.filter((r) => !r.complete).length,
  };
}
export function groups(rows: Row[], key: "dept" | "year" | "pid") {
  const map = new Map<string, Row[]>();
  for (const r of rows) {
    const id = String(r[key] ?? "none");
    if (!map.has(id)) map.set(id, []);
    map.get(id)!.push(r);
  }
  return [...map]
    .map(([id, list]) => {
      const r = list[0];
      return {
        id,
        label:
          key === "dept"
            ? r.department || "Unassigned"
            : key === "pid"
              ? r.proctor || "Unassigned"
              : "Year " + id,
        ...summary(list),
      };
    })
    .sort((a, b) => Number(b["New solves"]) - Number(a["New solves"]));
}

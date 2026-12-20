import test from "node:test";
import assert from "node:assert/strict";
import { activity, dates, groups, summary } from "../pages/hod/reportData.ts";

const today = "2026-01-02";
const range = dates("2026-01-01", today);
const sample = {
  dept: 1,
  pid: 8,
  year: 2,
  name: "Example",
  daily: 3,
  total: 17,
  sync: "Success",
  history: {
    "2025-12-29": 10,
    "2025-12-30": 11,
    "2025-12-31": 12,
    "2026-01-01": 14,
  },
};
const row = activity(sample, range, today);
test("daily baseline and year boundary", () => {
  assert.deepEqual(row.values, [2, 3]);
  assert.equal(summary([row]).Growth, "150.0%");
});
test("missing history does not become zero progress or growth", () => {
  const empty = activity(
    { ...sample, history: null, daily: null, sync: "Failed" },
    range,
    today,
  );
  assert.equal(empty.gain, null);
  assert.equal(empty.complete, false);
  const result = summary([empty, row]);
  assert.equal(result.Participation, "50.0%");
  assert.equal(result["Avg synced"], 17);
  assert.equal(result["Compared students"], 1);
});
test("same staff name and unassigned students remain distinct", () => {
  const roster = [row, { ...row, pid: 9 }, { ...row, pid: null, dept: 2 }];
  assert.equal(groups(roster, "pid").length, 3);
  assert.equal(groups(roster, "dept")[0].Students, 2);
});
test("a falling snapshot count is excluded", () => {
  const corrected = activity(
    { ...sample, history: { "2025-12-31": 22, "2026-01-01": 2 } },
    range,
    today,
  );
  assert.deepEqual(corrected.values, [null, 3]);
  assert.equal(summary([corrected]).Growth, "—");
});
test("inactivity requires complete coverage", () => {
  const inactive = activity({ ...sample, daily: 0 }, [today], today);
  const missing = activity(
    { ...sample, daily: null, history: null },
    [today],
    today,
  );
  const stats = summary([row, inactive, missing]);
  assert.deepEqual(
    [stats.Active, stats.Inactive, stats.Unknown, stats.Participation],
    [1, 1, 1, "33.3%"],
  );
});
test("falls back to stored dailyActivity when consecutive snapshot is missing", () => {
  const sparse = activity(
    {
      ...sample,
      history: { "2026-01-01": 14 },
      dailyActivity: { "2026-01-01": 5 },
      daily: 2,
    },
    range,
    today,
  );
  assert.deepEqual(sparse.values, [5, 2]);
  assert.equal(sparse.gain, 7);
});

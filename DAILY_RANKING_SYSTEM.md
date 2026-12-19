# CodeTrack: Daily Ranking System & Solving Timeframe Specification

---

## 1. Executive Summary

The **Daily Ranking System** in CodeTrack measures, ranks, and archives the daily problem-solving activity of students across all cohorts (2nd Year, 3rd Year, 4th Year) in the Department of Computer Science and Engineering.

To maintain 100% synchronization with LeetCode's global infrastructure, the daily solving timeframe strictly aligns with **LeetCode’s global 00:00:00 UTC day-flip**, mapped to **Asia/Kolkata (IST)**.

---

## 2. Daily Solving Timeframe & Operational Window

```
┌──────────────────────────────────────────────────────────────────────────────────────────┐
│                                 24-HOUR SOLVING WINDOW                                   │
├──────────────────────────────────────────────────────────────────────────────────────────┤
│  Timezone:               Asia/Kolkata (IST, UTC+05:30)                                   │
│  LeetCode Global Reset:  00:00:00 UTC = 05:30:00 AM IST                                 │
│  Window Start:           05:30:00 AM IST  (Day D)                                        │
│  Window End:             05:29:59 AM IST  (Day D+1)                                      │
│  Rollover Cron Trigger:  05:31:00 AM IST  (Day D+1, 60s buffer after LeetCode reset)     │
│  Cron Expression:        31 5 * * * (Asia/Kolkata)                                       │
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

### Timeline Walkthrough (Example Cycle: `2026-10-10`)

```
2026-10-10 05:30:00 AM IST  ──► Window OPENS for Cycle 2026-10-10
                            │   - Baseline initialized: daily_start_total = total_solved
                            │   - Starting daily count: daily_solved = 0
                            │
2026-10-10 Throughout Day   ──► Periodic syncs (every 6 hrs + on-demand)
                            │   - Live daily_solved updates dynamically
                            │
2026-10-11 05:29:59 AM IST  ──► Window CLOSES for Cycle 2026-10-10
                            │
2026-10-11 05:30:00 AM IST  ──► LeetCode global servers reset at 00:00:00 UTC
                            │   (60-second settlement buffer for upstream cache refresh)
                            │
2026-10-11 05:31:00 AM IST  ──► Automated Rollover Cron Trigger executes:
                                1. Closes Day D-1 (2026-10-10) -> saves ranking_snapshots & daily_activity
                                2. Idempotent baseline reset for Day D (2026-10-11)
                                3. Evaluates 3-day inactivity proctor alerts
                                4. Runs morning full sync across all 655+ profiles
```

---

## 3. Daily Solved Delta Calculation & Safety Clamping

### Mathematical Formula
$$\text{daily\_solved} = \max(0, \text{current\_total\_solved} - \text{daily\_start\_total})$$

### Defensive Clamping Rules
1. **Zero Floor**: If `current_total_solved < daily_start_total` due to upstream LeetCode recalculations, hidden problem adjustments, or profile anomalies, `daily_solved` strictly clamps to `0` (never negative).
2. **Idempotency Guard**: If the server restarts or the rollover job executes multiple times on the same date, the update runs with:
   ```sql
   WHERE baseline_cycle != ? OR baseline_cycle IS NULL
   ```
   This prevents accidental zeroing or corrupting of student progress.

---

## 4. Leaderboard Ranking & Tie-Breaking Hierarchy

When ranking students on the Daily Leaderboard, the system applies a strict 4-level tie-breaking hierarchy:

| Priority | Attribute | Sort Direction | Rationale |
|:---:|---|:---:|---|
| **1** | `daily_solved` / `range_solved` | **DESC** | Primary performance metric: most problems solved in the active 24h window. |
| **2** | `total_solved` | **DESC** | 1st Tiebreaker: lifetime total problems solved on LeetCode. |
| **3** | `ranking` | **ASC** | 2nd Tiebreaker: global LeetCode rank (lower numeric rank is superior). |
| **4** | `roll_number` | **ASC** | 3rd Tiebreaker: alphabetical institutional registration number. |

---

## 5. Daily Archival & Proctor Inactivity Alerting

### Archival at 05:31 AM IST
1. **`ranking_snapshots`**: Persists closing total solved, difficulty breakdown (`easy_solved`, `medium_solved`, `hard_solved`), and global ranking for the finalized day $D-1$.
2. **`daily_activity`**: Finalizes closing `solved_count` and `submissions_count` for day $D-1$.

### Inactivity Rule Engine
- **Threshold**: Students who solve **0 problems for 3 consecutive days** ($D-3, D-2, D-1$).
- **Alert Generation**: An automatic entry is created in `alerts` assigned to the student's Proctor and Department HOD.
- **Anti-Spam Filter**: Alerts are deduplicated; an unacknowledged alert is never duplicated within a 24-hour window.

---

## 6. Access Control & Visibility Scopes

- **Student**: Views their individual daily solved count, study streak, solved problem list, and department rank.
- **Proctor**: Views daily metrics, solved problem history, and inactivity warnings for their assigned cohort.
- **HOD / Placement / Admin**: Views college-wide and department-wide daily rankings, year-wise top performers (1st, 2nd, 3rd, 4th Year), and exports detailed Excel reports.

---

## 7. CLI & Operational Commands

```bash
# Check current active 5:30 AM cycle and student solved counts
npm run activity:check

# Preview 5:31 AM rollover without making changes (Dry Run)
npm run rollover:dry-run

# Manually trigger the complete rollover and morning sync
npm run rollover:run

# Run full test suite verifying date boundaries and pipeline logic
npm test
```

---

## 8. Copy-Pasteable Prompt Template for AI Agents & Systems

```markdown
You are the authoritative rule engine for CodeTrack's Daily Student Ranking and Activity Tracking System. Follow these strict operational rules:

1. Time Horizon & Boundary Constraints:
   - Timezone: Asia/Kolkata (IST, UTC+05:30).
   - Day Cycle Definition: Each study day runs from 05:30:00 AM IST (00:00:00 UTC) to 05:29:59 AM IST the following morning.
   - Rollover Trigger: 05:31:00 AM IST every day via cron schedule "31 5 * * *".
   - Cycle Key: Represented as "YYYY-MM-DD" matching the IST date when the 5:30 AM window opened.

2. Daily Problem Count Calculation:
   - Daily Solved Formula: daily_solved = GREATEST(0, current_total_solved - daily_start_total)
   - Clamping Rule: If current_total_solved < daily_start_total, daily_solved clamps strictly to 0 (never negative).
   - Baseline Synchronization: At 05:31 AM IST rollover, daily_start_total is set to total_solved, daily_solved is reset to 0, and baseline_cycle is updated to the new cycle date.

3. Daily Leaderboard Ranking Hierarchy (Tie-Breaking Rules):
   Rank all active students who solved >= 1 problem during the active window using this strict ordering:
   1. Primary Metric: daily_solved (DESC) — Most problems solved during the active window.
   2. 1st Tie-Breaker: total_solved (DESC) — Overall lifetime problems solved on LeetCode.
   3. 2nd Tie-Breaker: ranking (ASC) — Global LeetCode contest/profile rank (lower numeric rank is superior).
   4. 3rd Tie-Breaker: roll_number (ASC) — Institutional student registration number.

4. Daily Historical Archival & Inactivity Detection:
   - At 05:31 AM IST, the closing day D-1 is sealed:
     - Upsert closing day's total stats into ranking_snapshots (student_id, snapshot_date).
     - Upsert final daily solved and submission totals into daily_activity.
   - Inactivity Rule:
     - A student with 0 solved problems across 3 consecutive days (D-3, D-2, D-1) is flagged as INACTIVE.
     - Automatically generate an alert in the alerts table routed to their assigned Proctor and Department HOD.
     - Deduplication: Do not issue duplicate alerts if an unacknowledged alert was already created within the last 24 hours.

5. Scope-Based Access Controls:
   - Student View: Can view personal daily count, streak, and department rank.
   - Proctor View: Can view assigned cohort performance, rank, and inactivity alerts.
   - HOD / Admin View: Global department or college-wide daily rankings, top performers by year (1st, 2nd, 3rd, 4th year), and CSV/Excel export.
```

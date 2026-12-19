const reportDb = require("../config/db");

// Scope the roster before sending any data to the interactive report.
module.exports = async function dashboardReport(req, res, next) {
  try {
    const { isGlobal, isProctor, isHOD, userDepartmentId, userId } = req.scope;
    if (!isGlobal && (!(isProctor || isHOD) || !userDepartmentId)) {
      return res
        .status(403)
        .json({ error: "A department assignment is required." });
    }
    const conditions = [];
    const params = [];
    if (!isGlobal) {
      conditions.push("s.department_id = ?");
      params.push(userDepartmentId);
    }
    if (isProctor) {
      conditions.push("p.user_id = ? AND p.is_active");
      params.push(userId);
    }
    const today = new Date().toISOString().slice(0, 10);
    const [students] = await reportDb.query(
      `
      SELECT s.id, s.name, s.roll_number AS roll, s.year_of_study AS year, s.section,
        s.sync_status AS sync, s.department_id AS dept, d.code, d.name AS department,
        s.proctor_id AS pid, p.full_name AS proctor, l.total_solved AS total,
        l.easy_solved AS easy, l.medium_solved AS medium, l.hard_solved AS hard,
        l.contest_rating::float AS rating,
        (SELECT count(*)::int FROM student_contest_ranks c
          WHERE c.student_id=s.id AND c.contest_rank IS NOT NULL) AS contests,
        CASE WHEN l.baseline_cycle = ? AND s.sync_status='Success' THEN l.daily_solved END AS daily,
        (SELECT json_object_agg(to_char(r.snapshot_date,'YYYY-MM-DD'),r.total_solved)
          FROM ranking_snapshots r WHERE r.student_id=s.id
          AND r.snapshot_date BETWEEN ?::date - 90 AND ?::date) AS history
      FROM students s LEFT JOIN departments d ON d.id=s.department_id
      LEFT JOIN proctors p ON p.id=s.proctor_id
      LEFT JOIN leetcode_stats l ON l.student_id=s.id
      ${conditions.length ? "WHERE " + conditions.join(" AND ") : ""}
      ORDER BY d.code,s.year_of_study,s.roll_number`,
      [today, today, today, ...params],
    );
    const [departments] = isGlobal
      ? await reportDb.query(
          "SELECT id,code,name FROM departments ORDER BY code",
        )
      : [[]];
    res.set("Cache-Control", "private, no-store");
    res.json({ students, departments, today });
  } catch (err) {
    next(err);
  }
};

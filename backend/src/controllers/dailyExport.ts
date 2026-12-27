const Excel = require('exceljs');
const db = require('../config/db');
const DAY = 86400000;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const valid = (d) =>
  typeof d === 'string' &&
  /^\d{4}-\d\d-\d\d$/.test(d) &&
  d >= '0001-01-01' &&
  Number.isFinite(Date.parse(d)) &&
  iso(Date.parse(d)) === d;

module.exports = async function dailyExport(req, res, next) {
  try {
    const { from, to } = req.query;
    // Midnight UTC is the 05:30 IST LeetCode boundary.
    const today = iso(Date.now());
    if (
      !valid(from) ||
      !valid(to) ||
      to < from ||
      to > today ||
      Date.parse(to) - Date.parse(from) >= 366 * DAY
    )
      return res
        .status(400)
        .json({ error: 'Choose 1–366 days ending no later than the current coding day.' });
    const days = [];
    for (let ms = Date.parse(from); ms <= Date.parse(to); ms += DAY) days.push(iso(ms));
    const { userDepartmentId, isGlobal, isProctor, userId } = req.scope;
    const conditions = [],
      args = [today, from, to, from, to];
    if (!isGlobal) {
      if (!userDepartmentId) return res.sendStatus(403);
      conditions.push('s.department_id=?');
      args.push(userDepartmentId);
    }
    if (isProctor) {
      conditions.push('p.user_id=? AND p.is_active');
      args.push(userId);
    }
    for (const [key, col] of Object.entries({
      year: 's.year_of_study',
      dept: 's.department_id',
      pid: 's.proctor_id',
      section: 's.section',
    })) {
      const value = req.query[key];
      if (!value) continue;
      if (typeof value !== 'string' || value.length > 100) return res.sendStatus(400);
      if (value === 'none' && (key === 'dept' || key === 'pid')) conditions.push(col + ' IS NULL');
      else {
        conditions.push(col + '::text=?');
        args.push(value);
      }
    }
    const [rows] = await db.query(
      `SELECT s.name,s.roll_number,s.leetcode_username,s.year_of_study,s.section,d.name AS department,p.full_name AS proctor,
    CASE WHEN l.baseline_cycle=? AND s.sync_status='Success' THEN l.daily_solved END AS current_count,
    (SELECT json_object_agg(to_char(snapshot_date,'YYYY-MM-DD'),total_solved) FROM ranking_snapshots
       WHERE student_id=s.id AND snapshot_date BETWEEN ?::date-1 AND ?::date) AS history,
    (SELECT json_object_agg(to_char(activity_date,'YYYY-MM-DD'),solved_count) FROM daily_activity
       WHERE student_id=s.id AND activity_date BETWEEN ?::date AND ?::date) AS stored
    FROM students s LEFT JOIN departments d ON d.id=s.department_id
    LEFT JOIN proctors p ON p.id=s.proctor_id LEFT JOIN leetcode_stats l ON l.student_id=s.id
    ${conditions.length ? 'WHERE ' + conditions.join(' AND ') : ''}
    ORDER BY d.code,s.year_of_study,s.section,s.roll_number`,
      args,
    );
    if (!rows.length) return res.status(404).json({ error: 'No students match these filters.' });
    res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.attachment('Daily-coding-' + from + '-to-' + to + '.xlsx');
    const book = new Excel.stream.xlsx.WorkbookWriter({ stream: res, useStyles: true });
    const sheet = book.addWorksheet('Daily solves', { views: [{ state: 'frozen', xSplit: 2, ySplit: 1 }] });
    const labels = [
      'Student',
      'Register no.',
      'LeetCode ID',
      'Department',
      'Year',
      'Section',
      'Proctor',
      'Known total',
      'Days recorded',
      ...days,
    ];
    sheet.columns = labels.map((label, i) => ({ width: [30, 18, 24, 28, 9, 11, 26, 16, 17][i] || 15 }));
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: rows.length + 1, column: labels.length } };
    const header = sheet.addRow(labels);
    header.height = 26;
    header.eachCell((cell, i) => {
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: i === 8 ? 'FF986407' : 'FF20354A' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
    });
    header.commit();
    const previous = days.map((day) => iso(Date.parse(day) - DAY));
    for (const s of rows) {
      const values = days.map((day, i) => {
        if (day === today && s.current_count != null) return Number(s.current_count);
        const a = s.history?.[previous[i]],
          b = s.history?.[day];
        if (a != null && b != null) return b >= a ? b - a : null;
        return s.stored?.[day] ?? null;
      });
      const known = values.filter((n) => n != null);
      const row = sheet.addRow([
        s.name,
        s.roll_number,
        s.leetcode_username,
        s.department,
        s.year_of_study,
        s.section,
        s.proctor,
        known.length ? known.reduce((a, b) => a + b, 0) : 'N/A',
        known.length,
        ...values.map((v) => v ?? 'N/A'),
      ]);
      row.getCell(8).font = { bold: true, color: { argb: 'FF986407' } };
      row.commit();
    }
    sheet.commit();
    const notes = book.addWorksheet('Reading the report');
    notes.columns = [{ width: 110 }];
    for (const text of [
      'Daily coding · ' + from + ' to ' + to + ' (inclusive)',
      'Each day starts at 5:30 AM IST. Today includes only the latest synced results.',
      'Daily solves use changes between consecutive snapshots or stored daily counts.',
      '0 means no new problems solved. N/A means no reliable count was recorded.',
      'Known total sums recorded days only. Days recorded counts dates with a numeric result.',
    ])
      notes.addRow([text]).commit();
    notes.commit();
    await book.commit();
  } catch (error) {
    next(error);
  }
};

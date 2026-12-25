const pool = require('../config/db');

const YEARS = [1, 2, 3, 4];
const YEAR_LABELS = {
  1: '1st Year Proctors',
  2: '2nd Year Proctors',
  3: '3rd Year Proctors',
  4: '4th Year Proctors'
};

/**
 * Helper to derive section from register/roll number
 */
function deriveSection(rollNumber) {
  if (!rollNumber) return 'A';
  const match = rollNumber.match(/[A-Z0-9]{8}([A-Z0-9])/i);
  if (match) {
    const char = match[1].toUpperCase();
    if (['A', 'B', 'C', 'D', 'E', 'F'].includes(char)) return char;
  }
  return 'A';
}

/**
 * GET /api/v1/analytics/proctors
 * Returns real database-driven proctor performance metrics across all academic years
 */
async function getProctorPerformance(req, res, next) {
  try {
    const targetDeptId = req.scope?.userDepartmentId;
    if (!targetDeptId) return res.sendStatus(403);

    // Fetch proctors from database
    const [dbProctors] = await pool.query(
      `SELECT p.id, p.full_name AS name, u.email, p.designation, p.department AS department_name
       FROM proctors p
       LEFT JOIN users u ON p.user_id = u.id
       WHERE p.is_active = true AND u.is_active AND u.department_id = ?
       ORDER BY p.full_name ASC`, [targetDeptId]
    );

    const proctorsPool = dbProctors;

    const yearGroups = [];

    for (const year of YEARS) {
      // Fetch all students for this year
      const [students] = await pool.query(
        `SELECT s.id, s.roll_number, s.name, s.leetcode_username, s.year_of_study, s.section, s.sync_status,
                s.proctor_id, p.full_name AS proctor_name, u.email AS proctor_email,
                ls.total_solved, ls.easy_solved, ls.medium_solved, ls.hard_solved, ls.ranking,
                ls.contest_rating, ls.daily_start_total, ls.daily_solved, ls.weekly_solved, ls.monthly_solved,
                COALESCE(lc_hist.id_change_count, 0) AS id_change_count
         FROM students s
         LEFT JOIN proctors p ON s.proctor_id = p.id
         LEFT JOIN users u ON p.user_id = u.id
         LEFT JOIN leetcode_stats ls ON s.id = ls.student_id
         LEFT JOIN (
           SELECT student_id, COUNT(*)::int AS id_change_count
           FROM leetcode_id_history
           GROUP BY student_id
         ) lc_hist ON s.id = lc_hist.student_id
         WHERE s.year_of_study = ? AND s.department_id = ? AND (s.proctor_id IS NULL OR (u.department_id = s.department_id AND u.is_active))
         ORDER BY ls.total_solved DESC, s.name ASC`,
        [year, targetDeptId]
      );

      if (students.length === 0) {
        yearGroups.push({
          year,
          label: YEAR_LABELS[year],
          proctors: []
        });
        continue;
      }

      // Group students by proctor
      const proctorMap = new Map();

      // Ensure every proctor in pool is initialized
      proctorsPool.forEach(p => {
        proctorMap.set(p.id, {
          id: String(p.id),
          name: p.name,
          email: p.email,
          year,
          students: []
        });
      });

      // Distribute students
      students.forEach((s) => {
        if (!s.proctor_id) return; // Skip unassigned students in proctor view
        
        const assignedProctorId = s.proctor_id;
        if (!proctorMap.has(assignedProctorId)) {
          proctorMap.set(assignedProctorId, {
            id: String(assignedProctorId),
            name: s.proctor_name || `Faculty Proctor (${assignedProctorId})`,
            email: s.proctor_email || 'proctor@example.invalid',
            year,
            students: []
          });
        }
        proctorMap.get(assignedProctorId).students.push(s);
      });

      const proctorMetricsList = [];

      for (const [, pData] of proctorMap.entries()) {
        if (pData.students.length === 0) continue;

        const pStudents = pData.students;
        const totalCount = pStudents.length;

        const mappedStudents = pStudents.map(s => {
          const section = s.section ? String(s.section).toUpperCase() : deriveSection(s.roll_number);
          const totalSolved = s.total_solved || 0;
          const isActive = s.sync_status === 'Success' && totalSolved > 0;

          return {
            id: String(s.id),
            name: s.name,
            registerNo: s.roll_number,
            rollNumber: s.roll_number,
            leetcodeUsername: s.leetcode_username,
            year: s.year_of_study,
            section,
            proctorId: pData.id,
            proctorName: pData.name,
            totalSolved,
            easySolved: s.easy_solved || 0,
            mediumSolved: s.medium_solved || 0,
            hardSolved: s.hard_solved || 0,
            ranking: s.ranking,
            contestRating: Math.round(s.contest_rating || 0),
            dailySolved: s.daily_solved === null
              ? null
              : Math.max(0, (Number(s.total_solved) || 0) - (Number(s.daily_start_total) || 0)),
            weeklySolved: s.weekly_solved || 0,
            monthlySolved: s.monthly_solved || 0,
            idChangeCount: Number(s.id_change_count) || 0,
            status: isActive ? 'active' : totalSolved > 0 ? 'attention' : 'inactive',
            profile: {
              totalSolved,
              easySolved: s.easy_solved || 0,
              mediumSolved: s.medium_solved || 0,
              hardSolved: s.hard_solved || 0,
              ranking: s.ranking,
              contestRating: Math.round(s.contest_rating || 0),
              streak: 0
            }
          };
        });

        const attendedStudents = mappedStudents.filter(s => s.status === 'active' || s.totalSolved > 0);
        const notAttendedStudents = mappedStudents.filter(s => s.status === 'inactive' || s.totalSolved === 0);

        const activePercentage = totalCount > 0 ? Math.round((attendedStudents.length / totalCount) * 100) : 0;
        const attentionCount = notAttendedStudents.length;

        const uniqueSections = Array.from(new Set(mappedStudents.map(s => s.section))).sort();
        const assignedSections = uniqueSections.map(sec => `Y${year}-${sec}`);

        proctorMetricsList.push({
          id: pData.id,
          name: pData.name,
          email: pData.email,
          year,
          assignedSections: assignedSections.length > 0 ? assignedSections : [`Y${year}-A`],
          studentCount: totalCount,
          activePercentage,
          attentionCount,
          attendedStudents,
          notAttendedStudents
        });
      }

      yearGroups.push({
        year,
        label: YEAR_LABELS[year],
        proctors: proctorMetricsList
      });
    }

    res.json({
      success: true,
      data: {
        yearGroups
      }
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/v1/analytics/proctors/me
 * Returns metrics and students for the currently logged in Proctor
 */
async function getMyProctorDashboard(req, res, next) {
  try {
    const proctorId = req.user.id;
    const proctorName = req.user.name;
    const proctorEmail = req.user.email;

    // Fetch assigned students
    const [students] = await pool.query(
      `SELECT s.id, s.roll_number, s.name, s.leetcode_username, s.year_of_study, s.sync_status,
              ls.total_solved, ls.easy_solved, ls.medium_solved, ls.hard_solved, ls.ranking,
              ls.contest_rating, ls.daily_start_total, ls.daily_solved, ls.weekly_solved, ls.monthly_solved,
              COALESCE(lc_hist.id_change_count, 0) AS id_change_count
       FROM students s
       JOIN proctors p ON s.proctor_id = p.id
       LEFT JOIN leetcode_stats ls ON s.id = ls.student_id
       LEFT JOIN (
         SELECT student_id, COUNT(*)::int AS id_change_count
         FROM leetcode_id_history
         GROUP BY student_id
       ) lc_hist ON s.id = lc_hist.student_id
       WHERE p.user_id = ?
       ORDER BY ls.total_solved DESC, s.name ASC`,
      [proctorId]
    );

    const mappedStudents = students.map(s => {
      const section = deriveSection(s.roll_number);
      const totalSolved = s.total_solved || 0;
      const isActive = s.sync_status === 'Success' && totalSolved > 0;

      return {
        id: String(s.id),
        name: s.name,
        registerNo: s.roll_number,
        rollNumber: s.roll_number,
        leetcodeUsername: s.leetcode_username,
        year: s.year_of_study,
        section,
        proctorId: String(proctorId),
        proctorName,
        totalSolved,
        easySolved: s.easy_solved || 0,
        mediumSolved: s.medium_solved || 0,
        hardSolved: s.hard_solved || 0,
        ranking: s.ranking,
        contestRating: Math.round(s.contest_rating || 0),
        dailySolved: s.daily_solved === null
          ? null
          : Math.max(0, (Number(s.total_solved) || 0) - (Number(s.daily_start_total) || 0)),
        weeklySolved: s.weekly_solved || 0,
        monthlySolved: s.monthly_solved || 0,
        idChangeCount: Number(s.id_change_count) || 0,
        status: isActive ? 'active' : totalSolved > 0 ? 'attention' : 'inactive',
        profile: {
          totalSolved,
          easySolved: s.easy_solved || 0,
          mediumSolved: s.medium_solved || 0,
          hardSolved: s.hard_solved || 0,
          ranking: s.ranking,
          contestRating: Math.round(s.contest_rating || 0),
          streak: 0
        }
      };
    });

    const active = mappedStudents.filter(s => s.status === 'active');
    const attention = mappedStudents.filter(s => s.status === 'attention');
    const inactive = mappedStudents.filter(s => s.status === 'inactive');

    const totalEasy = mappedStudents.reduce((a, s) => a + s.easySolved, 0);
    const totalMedium = mappedStudents.reduce((a, s) => a + s.mediumSolved, 0);
    const totalHard = mappedStudents.reduce((a, s) => a + s.hardSolved, 0);
    const totalSolvedSum = mappedStudents.reduce((a, s) => a + s.totalSolved, 0);
    const avgSolved = mappedStudents.length > 0 ? Math.round(totalSolvedSum / mappedStudents.length) : 0;

    const ratings = mappedStudents.map(s => s.contestRating).filter(r => r > 0);
    const avgRating = ratings.length > 0 ? Math.round(ratings.reduce((a, b) => a + b, 0) / ratings.length) : 0;

    res.json({
      success: true,
      data: {
        proctor: {
          id: String(proctorId),
          name: proctorName,
          email: proctorEmail,
          designation: 'Faculty Proctor'
        },
        stats: {
          totalStudents: mappedStudents.length,
          activeCount: active.length,
          attentionCount: attention.length,
          inactiveCount: inactive.length,
          avgSolved,
          avgContestRating: avgRating,
          totalEasy,
          totalMedium,
          totalHard
        },
        students: mappedStudents
      }
    });
  } catch (err) {
    next(err);
  }
}

/**
 * Sanitize worksheet name to comply with Excel limits (max 31 chars, no invalid characters)
 */
function sanitizeSheetName(rawName, existingNames) {
  let clean = (rawName || 'Proctor')
    .replace(/[\\/?*[\]:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) clean = 'Proctor';
  clean = clean.substring(0, 27);
  let candidate = clean;
  let counter = 1;
  while (existingNames.has(candidate.toLowerCase())) {
    counter++;
    const suffix = ` (${counter})`;
    candidate = `${clean.substring(0, 31 - suffix.length)}${suffix}`;
  }
  existingNames.add(candidate.toLowerCase());
  return candidate;
}

/**
 * Style a single worksheet according to Contest Report standards
 */
function applyContestReportStylesToSheet(worksheet, headers, dataRows, summaryRowsData) {
  // Add Header Row
  const headerRow = worksheet.addRow(headers);
  headerRow.height = 36;
  headerRow.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FF1F2933' } };
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF0F4F8' } };

  headerRow.eachCell((cell) => {
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'medium', color: { argb: 'FF94A3B8' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } }
    };
  });

  // Add Data Rows
  dataRows.forEach((rowObj) => {
    const rowValues = headers.map(h => rowObj[h] !== undefined ? rowObj[h] : '');
    const row = worksheet.addRow(rowValues);
    row.height = 24;

    row.eachCell((cell, colNumber) => {
      const colHeader = headers[colNumber - 1] || '';

      // Base cell style
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.font = { name: 'Segoe UI', size: 10, color: { argb: 'FF334155' } };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } }
      };

      // Number formatting: numbers must remain pure numeric types in Excel
      if (typeof cell.value === 'number') {
        cell.numFmt = (colHeader === 'S.No' || colHeader === 'Year') ? '0' : '#,##0';
      }

      // 1. Status Column Styling
      if (colHeader === 'Status') {
        const val = String(cell.value || '').toLowerCase();
        if (val === 'active') {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } };
          cell.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FF166534' } };
        } else {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
          cell.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FF991B1B' } };
        }
      }

      // 2. Solved Columns Styling
      else if (colHeader === 'Total No of Problems Solved' || colHeader === 'Total Solved') {
        const numVal = Number(cell.value);
        if (numVal > 0) {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } };
          cell.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FF166534' } };
        } else {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
          cell.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FF991B1B' } };
        }
      }
    });
  });

  // Enable Excel AutoFilter dropdowns across all header columns
  if (dataRows.length > 0) {
    worksheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: dataRows.length + 1, column: headers.length }
    };
  }

  // Add Spacer Row
  worksheet.addRow([]);

  // Add Summary Rows if provided
  if (summaryRowsData && summaryRowsData.length > 0) {
    summaryRowsData.forEach((sData) => {
      const summaryValues = new Array(headers.length).fill('');
      summaryValues[1] = sData.label; // In 2nd column
      summaryValues[2] = sData.value; // In 3rd column

      const sRow = worksheet.addRow(summaryValues);
      sRow.height = 26;

      const labelCell = sRow.getCell(2);
      const valCell = sRow.getCell(3);

      labelCell.value = sData.label;
      labelCell.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: sData.textColor } };
      labelCell.alignment = { horizontal: 'center', vertical: 'middle' };
      labelCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: sData.color } };
      labelCell.border = {
        top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        right: { style: 'thin', color: { argb: 'FFCBD5E1' } }
      };

      valCell.value = sData.value;
      if (typeof sData.value === 'number') {
        valCell.numFmt = '#,##0';
      }
      valCell.font = { name: 'Segoe UI', size: 11, bold: true, color: { argb: sData.textColor } };
      valCell.alignment = { horizontal: 'center', vertical: 'middle' };
      valCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: sData.color } };
      valCell.border = {
        top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        right: { style: 'thin', color: { argb: 'FFCBD5E1' } }
      };
    });
  }

  // Adjust Column Widths dynamically
  worksheet.columns.forEach((col, idx) => {
    const headerText = headers[idx] || '';
    let maxLen = headerText.length;
    dataRows.forEach(rowObj => {
      const val = rowObj[headerText];
      if (val !== null && val !== undefined) {
        const len = String(val).length;
        if (len > maxLen) maxLen = len;
      }
    });
    col.width = Math.min(Math.max(maxLen + 4, 12), 32);
  });
}

/**
 * GET /api/v1/analytics/proctors/export
 * GET /api/v1/analytics/proctors/:proctorId/export
 *
 * Downloads year proctor reports in a single Excel file (.xlsx) where:
 * - Each proctor has their own separate worksheet formatted identically to the Contest Report
 * - The first sheet contains a "Proctors Summary" overview of all proctors
 * - All numbers are pure numeric values (not text strings)
 */
async function exportYearProctorsExcel(req, res, next) {
  try {
    const ExcelJS = require('exceljs');
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'CodeTrack Proctor Analytics';
    workbook.created = new Date();

    const rawYear = req.query.year;
    const yearNum = (rawYear && rawYear !== 'all') ? parseInt(String(rawYear), 10) : null;
    const targetProctorId = req.params.proctorId || req.query.proctorId || null;

    // Build SQL conditions respecting user scope
    const conditions = [];
    const condParams = [];

    if (yearNum) {
      conditions.push('s.year_of_study = ?');
      condParams.push(yearNum);
    }

    if (targetProctorId) {
      conditions.push('(s.proctor_id = ? OR p.id = ?)');
      condParams.push(targetProctorId, targetProctorId);
    }

    const { whereSql, params } = req.scope?.buildStudentWhere
      ? req.scope.buildStudentWhere('s', conditions, condParams)
      : {
          whereSql: conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '',
          params: condParams
        };

    const [students] = await pool.query(
      `SELECT s.id, s.roll_number, s.name, s.leetcode_username, s.year_of_study, s.section, s.sync_status,
              s.proctor_id, COALESCE(p.full_name, u.name) AS proctor_name, u.email AS proctor_email,
              ls.total_solved, ls.easy_solved, ls.medium_solved, ls.hard_solved, ls.ranking,
              ls.contest_rating, ls.daily_start_total, ls.daily_solved, ls.weekly_solved, ls.monthly_solved
       FROM students s
       LEFT JOIN proctors p ON s.proctor_id = p.id
       LEFT JOIN users u ON p.user_id = u.id
       LEFT JOIN leetcode_stats ls ON s.id = ls.student_id
       ${whereSql}
       ORDER BY s.year_of_study ASC, COALESCE(p.full_name, 'ZZZ') ASC, ls.total_solved DESC, s.name ASC`,
      params
    );

    // Group students by proctor
    const proctorMap = new Map();

    students.forEach((s) => {
      const pId = s.proctor_id ? String(s.proctor_id) : 'unassigned';
      const pName = s.proctor_name || (s.proctor_id ? `Proctor (${s.proctor_id})` : 'Unassigned Students');
      const pEmail = s.proctor_email || '';
      const section = s.section ? String(s.section).toUpperCase() : deriveSection(s.roll_number);

      if (!proctorMap.has(pId)) {
        proctorMap.set(pId, {
          id: pId,
          name: pName,
          email: pEmail,
          year: s.year_of_study,
          sections: new Set(),
          students: []
        });
      }

      const pGroup = proctorMap.get(pId);
      pGroup.sections.add(section);
      pGroup.students.push({
        ...s,
        section
      });
    });

    const proctorsList = Array.from(proctorMap.values());
    const existingSheetNames = new Set();

    // ──────────────────────────────────────────────────────────────────────────
    // Sheet 1: Proctors Overview Summary (if multiple proctors or full year)
    // ──────────────────────────────────────────────────────────────────────────
    if (!targetProctorId || proctorsList.length > 1) {
      const summarySheetTitle = yearNum ? `Year ${yearNum} Proctors Summary` : 'Proctors Summary';
      const summarySheetName = sanitizeSheetName(summarySheetTitle, existingSheetNames);
      const summaryWorksheet = workbook.addWorksheet(summarySheetName, { views: [{ showGridLines: true }] });

      const overviewHeaders = [
        'S.No',
        'Proctor Name',
        'Email Address',
        'Academic Year',
        'Assigned Sections',
        'Total Students',
        'Active Students',
        'Attention Needed',
        'Active Percentage',
        'Total Solved',
        'Average Solved'
      ];

      let grandTotalStudents = 0;
      let grandTotalActive = 0;
      let grandTotalAttention = 0;
      let grandTotalSolved = 0;

      const overviewDataRows = proctorsList.map((p, pIdx) => {
        const totalCount = p.students.length;
        const attended = p.students.filter(st => st.sync_status === 'Success' && (Number(st.total_solved) || 0) > 0);
        const attention = p.students.filter(st => !(st.sync_status === 'Success' && (Number(st.total_solved) || 0) > 0));
        const activePct = totalCount > 0 ? Math.round((attended.length / totalCount) * 100) : 0;
        const totalSolved = p.students.reduce((acc, curr) => acc + (Number(curr.total_solved) || 0), 0);
        const avgSolved = totalCount > 0 ? Math.round(totalSolved / totalCount) : 0;

        grandTotalStudents += totalCount;
        grandTotalActive += attended.length;
        grandTotalAttention += attention.length;
        grandTotalSolved += totalSolved;

        const secList = Array.from(p.sections).sort().map(sec => `Y${p.year}-${sec}`).join(', ');

        return {
          'S.No': Number(pIdx + 1),
          'Proctor Name': p.name,
          'Email Address': p.email || 'N/A',
          'Academic Year': `Year ${p.year}`,
          'Assigned Sections': secList || `Y${p.year}-A`,
          'Total Students': Number(totalCount),
          'Active Students': Number(attended.length),
          'Attention Needed': Number(attention.length),
          'Active Percentage': `${activePct}%`,
          'Total Solved': Number(totalSolved),
          'Average Solved': Number(avgSolved)
        };
      });

      const grandActivePct = grandTotalStudents > 0 ? Math.round((grandTotalActive / grandTotalStudents) * 100) : 0;
      const grandAvgSolved = grandTotalStudents > 0 ? Math.round(grandTotalSolved / grandTotalStudents) : 0;

      const overviewSummaryRows = [
        { label: 'Total Proctors', value: Number(proctorsList.length), color: 'FFE2E8F0', textColor: 'FF1E293B' },
        { label: 'Total Enrolled Students', value: Number(grandTotalStudents), color: 'FFE2E8F0', textColor: 'FF1E293B' },
        { label: 'Total Active Students', value: Number(grandTotalActive), color: 'FFDCFCE7', textColor: 'FF166534' },
        { label: 'Total Attention Needed', value: Number(grandTotalAttention), color: 'FFFEE2E2', textColor: 'FF991B1B' },
        { label: 'Overall Active Percentage', value: `${grandActivePct}%`, color: 'FFFFF9EC', textColor: 'FFB98228' },
        { label: 'Total Solved (All Students)', value: Number(grandTotalSolved), color: 'FFE2E8F0', textColor: 'FF1E293B' },
        { label: 'Overall Average Solved', value: Number(grandAvgSolved), color: 'FFE2E8F0', textColor: 'FF1E293B' }
      ];

      applyContestReportStylesToSheet(summaryWorksheet, overviewHeaders, overviewDataRows, overviewSummaryRows);
    }

    // ──────────────────────────────────────────────────────────────────────────
    // Separate Sheets: One Sheet for Each Proctor
    // ──────────────────────────────────────────────────────────────────────────
    const studentHeaders = [
      'S.No',
      'Register No',
      'Student Name',
      'LeetCode ID',
      'Year',
      'Section',
      'Status',
      'Total No of Problems Solved',
      'No of Easy',
      'No of Medium',
      'No of Hard',
      'Contest Rating',
      'Global Ranking',
      'Daily Solved'
    ];

    proctorsList.forEach((p) => {
      const cleanSheetName = sanitizeSheetName(p.name, existingSheetNames);
      const sheet = workbook.addWorksheet(cleanSheetName, { views: [{ showGridLines: true }] });

      let attendedCount = 0;
      let notAttendedCount = 0;
      let totalSolvedSum = 0;

      const dataRows = p.students.map((st, idx) => {
        const totalSolved = Number(st.total_solved) || 0;
        const isActive = st.sync_status === 'Success' && totalSolved > 0;

        if (isActive) {
          attendedCount++;
        } else {
          notAttendedCount++;
        }
        totalSolvedSum += totalSolved;

        const dailySolved = st.daily_solved === null
          ? 0
          : Math.max(0, (Number(st.total_solved) || 0) - (Number(st.daily_start_total) || 0));

        return {
          'S.No': Number(idx + 1),
          'Register No': st.roll_number || '',
          'Student Name': st.name || '',
          'LeetCode ID': st.leetcode_username || '',
          'Year': Number(st.year_of_study) || 1,
          'Section': st.section || 'A',
          'Status': isActive ? 'Active' : 'Need Attention',
          'Total No of Problems Solved': Number(totalSolved),
          'No of Easy': Number(st.easy_solved) || 0,
          'No of Medium': Number(st.medium_solved) || 0,
          'No of Hard': Number(st.hard_solved) || 0,
          'Contest Rating': st.contest_rating != null ? Math.round(Number(st.contest_rating)) : 0,
          'Global Ranking': (st.contest_global_rank || st.ranking) ? Number(st.contest_global_rank || st.ranking) : '-',
          'Daily Solved': Number(dailySolved)
        };
      });

      const activePercentage = p.students.length > 0 ? Math.round((attendedCount / p.students.length) * 100) : 0;
      const avgSolved = p.students.length > 0 ? Math.round(totalSolvedSum / p.students.length) : 0;

      const proctorSummaryRows = [
        { label: 'Total No of Students', value: Number(p.students.length), color: 'FFE2E8F0', textColor: 'FF1E293B' },
        { label: 'Active Students', value: Number(attendedCount), color: 'FFDCFCE7', textColor: 'FF166534' },
        { label: 'Attention Needed Students', value: Number(notAttendedCount), color: 'FFFEE2E2', textColor: 'FF991B1B' },
        { label: 'Active Percentage', value: `${activePercentage}%`, color: 'FFFFF9EC', textColor: 'FFB98228' },
        { label: 'Total Problems Solved', value: Number(totalSolvedSum), color: 'FFE2E8F0', textColor: 'FF1E293B' },
        { label: 'Average Solved / Student', value: Number(avgSolved), color: 'FFE2E8F0', textColor: 'FF1E293B' }
      ];

      applyContestReportStylesToSheet(sheet, studentHeaders, dataRows, proctorSummaryRows);
    });

    const buffer = await workbook.xlsx.writeBuffer();

    let filename = 'Proctors_Report.xlsx';
    if (targetProctorId && proctorsList.length === 1) {
      const safeName = proctorsList[0].name.replace(/[^a-zA-Z0-9]/g, '_');
      filename = `Proctor_Report_${safeName}_${yearNum ? `Year_${yearNum}` : 'All_Years'}.xlsx`;
    } else if (yearNum) {
      filename = `Proctors_Report_Year_${yearNum}.xlsx`;
    } else {
      filename = `Proctors_Report_All_Years.xlsx`;
    }

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getProctorPerformance,
  getMyProctorDashboard,
  exportYearProctorsExcel
};

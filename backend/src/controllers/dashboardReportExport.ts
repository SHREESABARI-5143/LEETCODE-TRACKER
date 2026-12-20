const ExcelJS = require('exceljs');

const FONT_NAME = 'Segoe UI';

function sanitizeSheetName(name: string, usedNames: Set<string>): string {
  const cleaned = String(name || 'Sheet')
    .replace(/[\[\]\*\?\/\\:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 31) || 'Sheet';

  let candidate = cleaned;
  let counter = 2;
  while (usedNames.has(candidate)) {
    const suffix = ` (${counter++})`;
    candidate = cleaned.slice(0, 31 - suffix.length) + suffix;
  }
  usedNames.add(candidate);
  return candidate;
}

function addStyledSheet(
  workbook: any,
  rawTitle: string,
  usedNames: Set<string>,
  options: {
    bannerTitle: string;
    subtitle: string;
    headers: string[];
    rows: Record<string, any>[];
    summaryItems?: Array<{ label: string; value: any; bg?: string; color?: string }>;
  }
) {
  const sheetName = sanitizeSheetName(rawTitle, usedNames);
  const ws = workbook.addWorksheet(sheetName, {
    views: [{ state: 'frozen', ySplit: 4, showGridLines: true }],
  });

  const { bannerTitle, subtitle, headers, rows, summaryItems } = options;
  const colCount = Math.max(headers.length, 1);

  // Row 1: Title Banner
  ws.mergeCells(1, 1, 1, colCount);
  const titleCell = ws.getCell(1, 1);
  titleCell.value = bannerTitle;
  titleCell.font = { name: FONT_NAME, size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF18334D' } };
  titleCell.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 };
  ws.getRow(1).height = 30;

  // Row 2: Subtitle / Metadata Banner
  ws.mergeCells(2, 1, 2, colCount);
  const subCell = ws.getCell(2, 1);
  subCell.value = subtitle;
  subCell.font = { name: FONT_NAME, size: 10, italic: true, color: { argb: 'FF475569' } };
  subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
  subCell.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 };
  subCell.border = {
    bottom: { style: 'medium', color: { argb: 'FFC58A22' } },
  };
  ws.getRow(2).height = 22;

  // Row 3: Spacer
  ws.getRow(3).height = 8;

  // Row 4: Table Header
  const headerRow = ws.getRow(4);
  headerRow.height = 32;
  headers.forEach((h, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = h;
    cell.font = { name: FONT_NAME, size: 10, bold: true, color: { argb: 'FF1F2933' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF0F4F8' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'medium', color: { argb: 'FF94A3B8' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
  });

  // Data Rows
  rows.forEach((rowObj, rIdx) => {
    const excelRow = ws.getRow(5 + rIdx);
    excelRow.height = 22;
    const isEven = rIdx % 2 === 1;

    headers.forEach((h, cIdx) => {
      const cell = excelRow.getCell(cIdx + 1);
      const rawVal = rowObj[h] !== undefined && rowObj[h] !== null ? rowObj[h] : '';
      cell.value = rawVal;
      cell.font = { name: FONT_NAME, size: 10, color: { argb: 'FF334155' } };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: isEven ? 'FFF8FAFC' : 'FFFFFFFF' },
      };
      cell.alignment = {
        horizontal: typeof rawVal === 'number' ? 'center' : (cIdx === 0 || h === 'Student' || h === 'Group' || h === 'Proctor' || h === 'Department' ? 'left' : 'center'),
        vertical: 'middle',
        wrapText: true,
      };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      };

      if (typeof rawVal === 'number') {
        cell.numFmt = h === 'S.No' || h === 'Year' ? '0' : '#,##0';
      }

      // Status & Metric Conditional Styling
      const lowerVal = String(rawVal).toLowerCase();
      if (h === 'Sync') {
        if (lowerVal === 'success') {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } };
          cell.font = { name: FONT_NAME, size: 10, bold: true, color: { argb: 'FF166534' } };
        } else if (lowerVal === 'failed') {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
          cell.font = { name: FONT_NAME, size: 10, bold: true, color: { argb: 'FF991B1B' } };
        } else if (lowerVal === 'pending') {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
          cell.font = { name: FONT_NAME, size: 10, bold: true, color: { argb: 'FF92400E' } };
        }
      } else if (h === 'History') {
        if (lowerVal === 'complete') {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } };
          cell.font = { name: FONT_NAME, size: 10, bold: true, color: { argb: 'FF166534' } };
        } else {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
          cell.font = { name: FONT_NAME, size: 10, bold: true, color: { argb: 'FF92400E' } };
        }
      } else if (h === 'New solves' || h === 'Active') {
        const n = Number(rawVal);
        if (rawVal !== '' && !Number.isNaN(n)) {
          if (n > 0) {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } };
            cell.font = { name: FONT_NAME, size: 10, bold: true, color: { argb: 'FF166534' } };
          } else if (h === 'New solves') {
            cell.font = { name: FONT_NAME, size: 10, color: { argb: 'FF64748B' } };
          }
        }
      } else if (h === 'Inactive') {
        const n = Number(rawVal);
        if (rawVal !== '' && !Number.isNaN(n) && n > 0) {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
          cell.font = { name: FONT_NAME, size: 10, bold: true, color: { argb: 'FF991B1B' } };
        }
      } else if (h === 'Participation' || h === 'Sync success') {
        cell.font = { name: FONT_NAME, size: 10, bold: true, color: { argb: 'FF1E293B' } };
      }
    });
  });

  if (rows.length > 0) {
    ws.autoFilter = {
      from: { row: 4, column: 1 },
      to: { row: 4 + rows.length, column: headers.length },
    };
  }

  // Optional summary block below table
  if (summaryItems && summaryItems.length > 0) {
    const startRow = 6 + rows.length;
    summaryItems.forEach((item, idx) => {
      const sRow = ws.getRow(startRow + idx);
      sRow.height = 24;
      const lblCell = sRow.getCell(1);
      const valCell = sRow.getCell(2);
      const bg = item.bg || 'FFE2E8F0';
      const color = item.color || 'FF1E293B';

      lblCell.value = item.label;
      lblCell.font = { name: FONT_NAME, size: 10, bold: true, color: { argb: color } };
      lblCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
      lblCell.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 };
      lblCell.border = {
        top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      };

      valCell.value = item.value ?? '—';
      if (typeof item.value === 'number') valCell.numFmt = '#,##0';
      valCell.font = { name: FONT_NAME, size: 11, bold: true, color: { argb: color } };
      valCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
      valCell.alignment = { horizontal: 'center', vertical: 'middle' };
      valCell.border = {
        top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      };
    });
  }

  // Dynamic Column Widths
  headers.forEach((h, idx) => {
    let maxLen = h.length;
    rows.forEach((r) => {
      const val = r[h];
      if (val !== null && val !== undefined) {
        const len = String(val).length;
        if (len > maxLen) maxLen = len;
      }
    });
    if (summaryItems && idx === 0) {
      summaryItems.forEach((it) => {
        if (it.label.length > maxLen) maxLen = it.label.length;
      });
    }
    ws.getColumn(idx + 1).width = Math.min(Math.max(maxLen + 5, 13), 38);
  });

  // Ensure merged banner fits comfortably on narrow sheets
  ws.pageSetup = {
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
  };
}

/**
 * POST /api/reports/dashboard/export
 * Generates a formatted multi-sheet ExcelJS report matching CodeTrack's other styled exports.
 */
module.exports = async function exportDashboardReportExcel(req, res, next) {
  try {
    const {
      scope = 'Report',
      start = '',
      end = '',
      totals = {},
      daily = [],
      departments = [],
      years = [],
      proctors = [],
      students = [],
      selectedStudents = [],
      splitByProctor = false,
      onlyMatches = false,
      filename = '',
    } = req.body || {};

    const institutionName = process.env.INSTITUTION_NAME || 'CodeTrack';
    const generatedAt = new Date().toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
    const dateRangeLabel = start && end ? `${start} to ${end}` : end || start || 'Current';
    const subtitle = `${institutionName}  |  Scope: ${scope}  |  Period: ${dateRangeLabel}  |  Generated: ${generatedAt}`;

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'CodeTrack Analytics';
    workbook.created = new Date();
    const usedNames = new Set<string>();

    const studentHeaders = [
      'S.No',
      'Student',
      'Roll',
      'Department',
      'Year',
      'Section',
      'Proctor',
      'New solves',
      'Lifetime solves',
      'Active days',
      'Sync',
      'History',
    ];
    const withSno = (list: any[]) =>
      list.map((r, i) => ({
        'S.No': i + 1,
        ...r,
      }));

    if (onlyMatches) {
      addStyledSheet(workbook, 'Students', usedNames, {
        bannerTitle: 'CodeTrack — Filtered Student Progress Report',
        subtitle,
        headers: studentHeaders,
        rows: withSno(Array.isArray(selectedStudents) ? selectedStudents : []),
        summaryItems: [
          { label: 'Total Matching Students', value: Array.isArray(selectedStudents) ? selectedStudents.length : 0, bg: 'FFE2E8F0', color: 'FF1E293B' },
        ],
      });
    } else {
      // 1. Overview Sheet
      const overviewRows = Object.entries(totals).map(([metric, value]) => ({
        Metric: metric,
        Value: value,
      }));
      addStyledSheet(workbook, 'Overview', usedNames, {
        bannerTitle: 'CodeTrack — Performance Overview Report',
        subtitle,
        headers: ['Metric', 'Value'],
        rows: overviewRows,
      });

      // 2. Daily Participation Sheet
      if (Array.isArray(daily) && daily.length > 0) {
        addStyledSheet(workbook, 'Daily', usedNames, {
          bannerTitle: 'Daily Participation Breakdown',
          subtitle,
          headers: ['date', 'day', 'Active', 'Observed'],
          rows: daily,
        });
      }

      // 3. Group Comparison Sheets
      const addGroupSheet = (title: string, banner: string, list: any[]) => {
        if (!Array.isArray(list) || list.length === 0) return;
        const headers = ['Group', ...Object.keys(list[0]).filter((k) => k !== 'id' && k !== 'label')];
        const formattedRows = list.map((g) => ({ Group: g.label, ...g }));
        addStyledSheet(workbook, title, usedNames, {
          bannerTitle: banner,
          subtitle,
          headers,
          rows: formattedRows,
        });
      };

      addGroupSheet('Departments', 'Department Performance Comparison', departments);
      addGroupSheet('Years', 'Year-wise Performance Comparison', years);
      addGroupSheet('Proctors', 'Proctor Performance Comparison', proctors);

      // 4. Students Sheet
      if (Array.isArray(students) && students.length > 0) {
        addStyledSheet(workbook, 'Students', usedNames, {
          bannerTitle: 'Complete Scoped Student Roster',
          subtitle,
          headers: studentHeaders,
          rows: withSno(students),
          summaryItems: [
            { label: 'Total Students', value: Number(totals.Students ?? students.length), bg: 'FFE2E8F0', color: 'FF1E293B' },
            { label: 'Active Students', value: Number(totals.Active ?? 0), bg: 'FFDCFCE7', color: 'FF166534' },
            { label: 'Inactive Students', value: Number(totals.Inactive ?? 0), bg: 'FFFEE2E2', color: 'FF991B1B' },
            { label: 'Participation Rate', value: totals.Participation ?? '—', bg: 'FFFFF9EC', color: 'FFB98228' },
          ],
        });
      }

      // 5. Filtered Selection Sheet (if narrowed)
      if (
        Array.isArray(selectedStudents) &&
        selectedStudents.length > 0 &&
        selectedStudents.length !== students.length
      ) {
        addStyledSheet(workbook, 'Selected students', usedNames, {
          bannerTitle: 'Filtered Student Selection',
          subtitle,
          headers: studentHeaders,
          rows: withSno(selectedStudents),
        });
      }

      // 6. Per-Proctor Worksheets
      if (splitByProctor && Array.isArray(proctors) && Array.isArray(students)) {
        proctors.forEach((p: any) => {
          const pName = p.label || 'Unassigned';
          const pStudents = students.filter((s: any) => (s.Proctor || 'Unassigned') === pName);
          if (pStudents.length === 0) return;
          addStyledSheet(workbook, pName, usedNames, {
            bannerTitle: `Proctor Report — ${pName}`,
            subtitle,
            headers: studentHeaders,
            rows: withSno(pStudents),
            summaryItems: [
              { label: 'Assigned Students', value: pStudents.length, bg: 'FFE2E8F0', color: 'FF1E293B' },
              { label: 'Active Students', value: Number(p.Active ?? 0), bg: 'FFDCFCE7', color: 'FF166534' },
              { label: 'Inactive Students', value: Number(p.Inactive ?? 0), bg: 'FFFEE2E2', color: 'FF991B1B' },
              { label: 'Participation Rate', value: p.Participation ?? '—', bg: 'FFFFF9EC', color: 'FFB98228' },
            ],
          });
        });
      }
    }

    const safeFile =
      (filename || `CodeTrack-${start || 'report'}-${end || new Date().toISOString().slice(0, 10)}.xlsx`)
        .replace(/[^a-zA-Z0-9._-]/g, '_');

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFile}"`);
    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    next(err);
  }
};

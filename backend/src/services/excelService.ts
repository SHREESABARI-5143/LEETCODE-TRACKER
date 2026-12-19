const xlsx = require('xlsx');
const validators = require('../utils/validators');

function autoFitColumns(worksheet, data) {
  if (!data || data.length === 0) return;
  const colWidths = [];
  const keys = Object.keys(data[0]);

  keys.forEach((key) => {
    let maxLen = key.toString().length;
    data.forEach(row => {
      const val = row[key];
      if (val !== null && val !== undefined) {
        const len = val.toString().length;
        if (len > maxLen) maxLen = len;
      }
    });
    colWidths.push({ wch: Math.min(Math.max(maxLen + 4, 12), 65) });
  });

  worksheet['!cols'] = colWidths;
}

function isNilString(str) {
  if (!str) return true;
  const s = String(str).trim().toLowerCase();
  return !s || s === 'nill' || s === 'nil' || s === 'n/a' || s === 'na' || s === 'none' || s === 'null' || s === '0' || s === '-';
}

function cleanStudentName(rawName) {
  if (!rawName) return '';
  let str = String(rawName).trim();
  str = str.replace(/^\d+[\.\-\)]\s*/, '');
  return str;
}

function parseExcelFile(filePath, defaultYear = 1, defaultPlacementStatus = 'Placement') {
  const workbook = xlsx.readFile(filePath);
  const valid = [];
  const invalid = [];
  const duplicates = [];
  const errorReport = [];
  const seenRollNumbers = new Set();
  let totalRecords = 0;

  if (workbook.SheetNames.length === 0) {
    return {
      totalRecords: 0,
      valid,
      invalid,
      duplicates,
      errorReport: [{ row: 0, message: 'Excel spreadsheet is empty' }]
    };
  }

  const isSNoHeader = (h) => /^\s*(s\.?\s*l?\.?\s*n?o?\.?|sno\.?|s\.?\s*n\.?|serial\.?|#|index|no\.)\s*$/i.test(h.trim());

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    const rowData = xlsx.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '' });
    
    if (rowData.length === 0) continue;

    let headerRowIndex = -1;
    let proctorName = '';

    for (let i = 0; i < Math.min(15, rowData.length); i++) {
       const row = rowData[i] || [];
       const rowStr = row.slice(0, 10).map(c => String(c)).join(' ');
       
       const proctorMatch = rowStr.match(/(?:Proctor|Staff|Faculty|Mentor|Guide|Incharge|Advisor|Tutor)\s*(?:Name|In-?charge)?\s*[:\-]\s*([^(]+)/i);
       if (proctorMatch) {
         proctorName = proctorMatch[1].trim();
       }
       
       if (row.some(cell => /reg\.?\s*no|regno|register\s*number|register\s*no|roll\s*number|roll\s*no|student\s*id|^roll$/i.test(String(cell).trim()))) {
         headerRowIndex = i;
         break;
       }
    }

    // Fallback: If no proctorName found in top title rows, check if sheetName is a proctor name (non-generic & not a class section name)
    const isClassSectionSheet = /^(cse|ece|eee|mech|civil|it|aids|aiml|sec|section|class)?[\s\-_]*[a-d]$/i.test(sheetName.trim());
    if (!proctorName && sheetName && !isClassSectionSheet && !/^(sheet|student|roster|table|data|year|export|page|list|default)/i.test(sheetName.trim())) {
      proctorName = sheetName.trim();
    }

    let rowsToProcess = [];
    if (headerRowIndex >= 0) {
       rowsToProcess = xlsx.utils.sheet_to_json(sheet, { range: headerRowIndex, raw: false, defval: '' });
    } else {
       rowsToProcess = xlsx.utils.sheet_to_json(sheet, { raw: false, defval: '' });
    }

    if (rowsToProcess.length === 0) continue;

    const sampleRow = rowsToProcess[0];
    const headers = Object.keys(sampleRow);
    let rollKey = headers.find(h => !isSNoHeader(h) && /roll\s*number|roll\s*no|reg\.?\s*no|regno|register\s*number|register\s*no|student\s*id|^roll$/i.test(h.trim()));
    let nameKey = headers.find(h => !isSNoHeader(h) && /student\s*name|^name$|name\s*of\s*the\s*student|student|proetee\s*name|protege\s*name|proetee|protege/i.test(h.trim()));
    let usernameKey = headers.find(h => !isSNoHeader(h) && /leetcode\s*id|leetcode\s*username|username|leetcode\s*user|handle/i.test(h.trim()));
    let profileUrlKey = headers.find(h => !isSNoHeader(h) && /profile\s*link|leetcode\s*profile\s*url|profile\s*url|^profile$|link|url|leetcode\s*link|leetcode/i.test(h.trim()));
    let yearKey = headers.find(h => !isSNoHeader(h) && /^year\s*of\s*study$|^year$|^batch$/i.test(h.trim()));
    let placementKey = headers.find(h => !isSNoHeader(h) && /placement\s*status|placement|category|type|placed/i.test(h.trim()));

    const nonSNoHeaders = headers.filter(h => !isSNoHeader(h));
    if (!rollKey && nonSNoHeaders.length >= 1) rollKey = nonSNoHeaders[0];
    if (!nameKey && nonSNoHeaders.length >= 2) nameKey = nonSNoHeaders[1];
    if (!usernameKey && nonSNoHeaders.length >= 3) usernameKey = nonSNoHeaders[2];
    if (!profileUrlKey && nonSNoHeaders.length >= 4) profileUrlKey = nonSNoHeaders[3];

    let proctorKey = headers.find(h => !isSNoHeader(h) && /proctor|mentor|faculty|staff|guide|incharge|in-charge|advisor|tutor/i.test(h.trim()));

    let sectionKey = headers.find(h => !isSNoHeader(h) && /^section$|^sec$|^class\s*section$|^sec\.?$/i.test(h.trim()));

    if (!rollKey || !nameKey) {
      errorReport.push({ row: 0, message: `Could not detect required columns in sheet ${sheetName}` });
      continue;
    }

    totalRecords += rowsToProcess.length;

    rowsToProcess.forEach((row, index) => {
      const rowNum = index + 2 + (headerRowIndex > 0 ? headerRowIndex : 0);
      let rollNumber = row[rollKey] ? String(row[rollKey]).trim() : '';
      let name = row[nameKey] ? cleanStudentName(row[nameKey]) : '';
      const rawUsername = usernameKey && row[usernameKey] ? String(row[usernameKey]).trim() : '';
      const rawProfileUrl = profileUrlKey && row[profileUrlKey] ? String(row[profileUrlKey]).trim() : '';
      const rawYear = yearKey && row[yearKey] ? row[yearKey] : defaultYear;
      const rawPlacement = placementKey && row[placementKey] ? String(row[placementKey]).trim() : defaultPlacementStatus;
      const rawSection = sectionKey && row[sectionKey] ? String(row[sectionKey]).trim() : '';
      
      // Determine section from row or sheet tab name (e.g. CSE -A -> A)
      let section = 'A';
      if (rawSection) {
        const match = rawSection.match(/(?:sec|section|cse|ece|eee|mech|civil|it|aids|aiml|class)?[\s\-_]*([a-d])\b/i);
        section = match ? match[1].toUpperCase() : rawSection.trim().toUpperCase();
      } else if (sheetName) {
        const match = String(sheetName).trim().match(/(?:sec|section|cse|ece|eee|mech|civil|it|aids|aiml|class)?[\s\-_]*([a-d])\b/i);
        if (match) section = match[1].toUpperCase();
      }

      // Determine proctor name for this row:
      // Try column first, fallback to merged sheet-level header if available
      let rowProctorName = proctorKey && row[proctorKey] ? String(row[proctorKey]).trim() : proctorName;

      if (!rollNumber && !name && !rawUsername && !rawProfileUrl) {
        return;
      }

      // Filter out header row residue (e.g. S.No, Reg.No, Student Name, Leetcode link)
      if (isSNoHeader(rollNumber) || isSNoHeader(name) ||
          /^(reg\.?\s*no|regno|register\s*no|register\s*number|roll\s*number|roll\s*no|student\s*id|roll)$/i.test(rollNumber) ||
          /^(student\s*name|name|proetee\s*name|protege\s*name|proetee|protege)$/i.test(name) ||
          /^(student\s*name|name|proetee\s*name|protege\s*name)$/i.test(rollNumber) ||
          /^(reg\.?\s*no|regno|register\s*no|roll\s*number)$/i.test(name)) {
        return;
      }

      if (name && (!rollNumber || isSNoHeader(rollKey))) {
        const regPattern = /([0-9]{2}[A-Z0-9]{2,8}[0-9]{2,5})/i;
        const match = name.match(regPattern);
        if (match) {
          rollNumber = match[1].trim();
          name = name.replace(match[0], '').replace(/^[\s\-\:\.\)]+/, '').replace(/[\s\-\:\.\(]+$/, '').trim();
        }
      }

      if (!rollNumber) {
        invalid.push({ row: rowNum, rollNumber, name, reason: 'Missing Roll Number' });
        errorReport.push({ row: rowNum, message: 'Roll Number cannot be empty' });
        return;
      }

      if (!name) {
        invalid.push({ row: rowNum, rollNumber, name, reason: 'Missing Student Name' });
        errorReport.push({ row: rowNum, message: 'Student Name cannot be empty' });
        return;
      }

      const normRoll = rollNumber.toUpperCase();
      if (seenRollNumbers.has(normRoll)) {
        duplicates.push({ row: rowNum, rollNumber, name, reason: 'Duplicate Roll Number in spreadsheet' });
        errorReport.push({ row: rowNum, message: `Duplicate Roll Number: ${rollNumber}` });
        return;
      }
      seenRollNumbers.add(normRoll);

      let parsedHandle = null;
      let finalProfileLink = '';
      const urlValidation = validators.parseProfileUrl(rawProfileUrl || rawUsername);

      if (urlValidation.isValid) {
        parsedHandle = urlValidation.username;
        finalProfileLink = urlValidation.fullUrl;
      } else if (!isNilString(rawUsername)) {
        parsedHandle = rawUsername.trim();
        finalProfileLink = `https://leetcode.com/u/${parsedHandle}/`;
      } else {
        parsedHandle = `NIL_${normRoll}`;
        finalProfileLink = '';
      }

      let parsedYear = parseInt(rawYear, 10);
      if (isNaN(parsedYear) || parsedYear < 1 || parsedYear > 4) {
        parsedYear = parseInt(defaultYear, 10) || 1;
      }

      valid.push({
        roll_number: rollNumber,
        name,
        year_of_study: parsedYear,
        section,
        placement_status: rawPlacement || 'Placement',
        leetcode_username: parsedHandle,
        profile_link: finalProfileLink,
        sync_status: parsedHandle.startsWith('NIL_') ? 'Failed' : 'Pending',
        raw_proctor_name: rowProctorName
      });
    });
  }

  return {
    totalRecords,
    valid,
    invalid,
    duplicates,
    errorReport
  };
}

function generateMultiSheetReportExcel({ overall, yearWise, departmentComparison, students, institutionName = process.env.INSTITUTION_NAME || 'Institution' }) {
  const wb = xlsx.utils.book_new();

  // Sheet 1: Overall Summary
  const summaryRows = [
    { 'Metric': 'Institution', 'Value': institutionName },
    { 'Metric': 'Report Generated At', 'Value': new Date().toLocaleString() },
    { 'Metric': 'Total Students', 'Value': Number(overall.totalStudents) || 0 },
    { 'Metric': 'Active Students', 'Value': Number(overall.activeStudents) || 0 },
    { 'Metric': 'Active Ratio', 'Value': `${overall.activePercentage}%` },
    { 'Metric': 'Students Analysed', 'Value': Number(overall.analyzedStudents) || 0 },
    { 'Metric': 'Total Problems Solved', 'Value': Number(overall.totalSolved) || 0 },
    { 'Metric': 'Average Solved / Student', 'Value': Number(overall.avgSolved) || 0 },
    { 'Metric': 'Easy Solved', 'Value': Number(overall.difficultyBreakdown?.easy) || 0 },
    { 'Metric': 'Medium Solved', 'Value': Number(overall.difficultyBreakdown?.medium) || 0 },
    { 'Metric': 'Hard Solved', 'Value': Number(overall.difficultyBreakdown?.hard) || 0 },
    { 'Metric': 'Sync Status - Success', 'Value': Number(overall.syncHealth?.Success) || 0 },
    { 'Metric': 'Sync Status - Pending', 'Value': Number(overall.syncHealth?.Pending) || 0 },
    { 'Metric': 'Sync Status - Failed', 'Value': Number(overall.syncHealth?.Failed) || 0 }
  ];
  const summaryWs = xlsx.utils.json_to_sheet(summaryRows);
  autoFitColumns(summaryWs, summaryRows);
  xlsx.utils.book_append_sheet(wb, summaryWs, 'Overall Summary');

  // Sheet 2: Year-wise Performance
  if (yearWise && yearWise.length > 0) {
    const yearRows = yearWise.map(y => ({
      'Year': y.label || `${y.year} Year`,
      'Total Enrolled': Number(y.totalStudents) || 0,
      'Active Students': Number(y.activeStudents) || 0,
      'Total Solved': Number(y.totalSolved) || 0,
      'Average Solved': Number(y.avgSolved) || 0,
      'Avg Easy': Number(y.avgEasy) || 0,
      'Avg Medium': Number(y.avgMedium) || 0,
      'Avg Hard': Number(y.avgHard) || 0,
      'Top Coder': y.topStudent ? y.topStudent.name : 'N/A',
      'Top Coder Roll': y.topStudent ? y.topStudent.rollNumber : 'N/A',
      'Top Coder Solved': y.topStudent && y.topStudent.totalSolved != null ? Number(y.topStudent.totalSolved) : '-'
    }));
    const yearWs = xlsx.utils.json_to_sheet(yearRows);
    autoFitColumns(yearWs, yearRows);
    xlsx.utils.book_append_sheet(wb, yearWs, 'Year Performance');
  }

  // Sheet 3: Department Comparison (if present)
  if (departmentComparison && departmentComparison.length > 0) {
    const deptRows = departmentComparison.map(d => ({
      'Department': d.name,
      'Code': d.code,
      'Total Students': Number(d.totalStudents) || 0,
      'Active Students': Number(d.activeStudents) || 0,
      'Total Solved': Number(d.totalSolved) || 0,
      'Average Solved': Number(d.avgSolved) || 0,
      'Avg Easy': Number(d.avgEasy) || 0,
      'Avg Medium': Number(d.avgMedium) || 0,
      'Avg Hard': Number(d.avgHard) || 0
    }));
    const deptWs = xlsx.utils.json_to_sheet(deptRows);
    autoFitColumns(deptWs, deptRows);
    xlsx.utils.book_append_sheet(wb, deptWs, 'Department Comparison');
  }

  // Sheet 4: Student Details
  if (students && students.length > 0) {
    const studentRows = students.map((s, idx) => ({
      'Rank': Number(idx + 1),
      'Roll Number': s.roll_number,
      'Name': s.name,
      'Year': s.year_of_study ? `${s.year_of_study} Year` : '',
      'Placement Status': s.placement_status || 'Placement',
      'Department': s.department_code || s.department_name || '',
      'LeetCode Handle': s.leetcode_username,
      'Total Solved': Number(s.total_solved) || 0,
      'Easy': Number(s.easy_solved) || 0,
      'Medium': Number(s.medium_solved) || 0,
      'Hard': Number(s.hard_solved) || 0,
      'Global Ranking': s.ranking ? Number(s.ranking) : '-',
      'Sync Status': s.sync_status || 'Pending'
    }));
    const studentWs = xlsx.utils.json_to_sheet(studentRows);
    autoFitColumns(studentWs, studentRows);
    xlsx.utils.book_append_sheet(wb, studentWs, 'Student Directory');
  }

  return xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

function generateSampleTemplateExcel() {
  const wb = xlsx.utils.book_new();
  const sampleData = [
    {
      'Roll Number': '2025CS001',
      'Student Name': 'Sample Student A',
      'Year of Study': 1,
      'Placement Status': 'Placement',
      'Proctor Name': 'Dr. S. Ramesh',
      'LeetCode Username': 'tourist',
      'LeetCode Profile URL': 'https://leetcode.com/u/tourist/'
    },
    {
      'Roll Number': '2025CS002',
      'Student Name': 'Sample Student B',
      'Year of Study': 1,
      'Placement Status': 'Placement',
      'Proctor Name': 'Ms. P. Devika',
      'LeetCode Username': 'neal_wu',
      'LeetCode Profile URL': 'https://leetcode.com/u/neal_wu/'
    }
  ];

  const ws = xlsx.utils.json_to_sheet(sampleData);
  autoFitColumns(ws, sampleData);
  xlsx.utils.book_append_sheet(wb, ws, 'Student Roster Template');

  return xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

module.exports = {
  parseExcelFile,
  generateMultiSheetReportExcel,
  generateSampleTemplateExcel,
  autoFitColumns
};

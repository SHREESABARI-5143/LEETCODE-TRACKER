const fs = require('fs');
const bcrypt = require('bcrypt');
const pool = require('../config/db');
const excelService = require('../services/excelService');

const { normalizeProctorName, fuzzyMatchProctor } = require('../utils/nameNormalizer');
const idHistoryService = require('../services/idHistoryService');

async function uploadStudents(req, res, next) {
  if (!req.file) {
    return res.status(400).json({ error: 'No Excel file uploaded.' });
  }

  const filePath = req.file.path;
  const defaultYear = parseInt(req.body.year || req.body.year_of_study, 10) || 1;
  const defaultPlacementStatus = req.body.placement_status || 'Placement';

  try {
    const parseResult = excelService.parseExcelFile(filePath, defaultYear, defaultPlacementStatus);

    const mapped = [];
    const unmatched = [];
    let dbProctors = [];
    
    if (parseResult.valid.length > 0) {
      const conn = pool;
      {
        // Fetch proctors and their aliases
        const [proctors] = await conn.query(`SELECT p.id,p.full_name,p.normalized_name,p.department FROM proctors p JOIN users u ON p.user_id=u.id WHERE p.is_active AND u.is_active AND u.department_id=?`,[req.user.department_id]);
        dbProctors = proctors;
        const [dbAliases] = await conn.query(`SELECT proctor_id, alias_normalized FROM proctor_aliases`);
        
        // Build map
        const proctorsList = dbProctors.map(p => {
          const aliases = dbAliases.filter(a => a.proctor_id === p.id).map(a => a.alias_normalized);
          return { ...p, aliases: [p.normalized_name, ...aliases] };
        });

        for (const student of parseResult.valid) {
          if (student.raw_proctor_name) {
             const norm = normalizeProctorName(student.raw_proctor_name);
             const matched = proctorsList.find(p => fuzzyMatchProctor(norm, p.aliases));
             if (matched) {
               mapped.push({ ...student, proctor_id: matched.id, proctor_name: matched.full_name });
             } else {
               unmatched.push({ ...student, proctor_id: null, proctor_name: student.raw_proctor_name });
             }
          } else {
             mapped.push({ ...student, proctor_id: null, proctor_name: null }); // no proctor provided
          }
        }
      }
    }

    try {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch (e) {}

    res.json({
      success: true,
      preview: true,
      totalRecords: parseResult.totalRecords,
      mapped,
      unmatched,
      proctors: dbProctors,
      invalidRecords: parseResult.invalid,
      duplicateRecords: parseResult.duplicates,
      errorReport: parseResult.errorReport
    });
  } catch (err) {
    try {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch (e) {}
    next(err);
  }
}

async function commitUpload(req, res, next) {
  const { fileName, defaultYear, mapped, unmatched, errors, autoCreateProctors } = req.body;
  const targetDeptId = req.user.department_id;
  if(!targetDeptId || (req.body.targetDeptId && Number(req.body.targetDeptId)!==targetDeptId))return res.sendStatus(403);

  let successfulCount = 0;
  let failedCount = (errors || []).length;
  
  const allStudents = [...(mapped || []), ...(unmatched || [])];
  
  if (allStudents.length === 0) {
    return res.status(400).json({ error: 'No valid students to commit.' });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const uploadedBy = req.user?.id || null;

    // Build proctor lookup list with aliases for fuzzy matching
    const [dbProctors] = await conn.query(`SELECT p.id,p.full_name,p.normalized_name,p.department FROM proctors p JOIN users u ON p.user_id=u.id WHERE p.is_active AND u.is_active AND u.department_id=?`,[req.user.department_id]);
    const [dbAliases] = await conn.query(`SELECT proctor_id, alias_normalized FROM proctor_aliases`);
    const proctorsList = dbProctors.map(p => {
      const aliases = dbAliases.filter(a => a.proctor_id === p.id).map(a => a.alias_normalized);
      return { ...p, aliases: [p.normalized_name, ...aliases] };
    });

    // Cache created proctors in transaction to avoid duplicate creations
    const createdProctors = new Map();

    for (const student of allStudents) {
      try {
        let finalProctorId = student.proctor_id && student.proctor_id !== 'AUTO_CREATE' ? Number(student.proctor_id) : null;
        if(finalProctorId && !dbProctors.some(p=>p.id===finalProctorId)){failedCount++;continue;}
        const nameToMatch = student.raw_proctor_name || student.proctor_name;

        // Attempt fuzzy matching if no proctor_id is assigned
        if (!finalProctorId && nameToMatch) {
          const rawNameClean = String(nameToMatch).trim();
          const normName = normalizeProctorName(rawNameClean);

          if (normName) {
            if (createdProctors.has(normName)) {
              finalProctorId = createdProctors.get(normName);
            } else {
              const matched = proctorsList.find(p => fuzzyMatchProctor(normName, p.aliases));

              if (matched) {
                finalProctorId = matched.id;
              } else if (autoCreateProctors || student.proctor_id === 'AUTO_CREATE') {
                // Auto create missing proctor
                let emailName = normName || 'proctor';
                let email = `${emailName}@example.invalid`;
                let attempt = 0;
                while (true) {
                  const [chk] = await conn.query('SELECT id FROM users WHERE email = ?', [email]);
                  if (chk.length === 0) break;
                  attempt++;
                  email = `${emailName}${attempt}@example.invalid`;
                }

                const defaultPassHash = await bcrypt.hash(require('crypto').randomBytes(32).toString('hex'), 12);
                const [insertUser] = await conn.query(
                  `INSERT INTO users (name, email, password_hash, role, is_active,department_id, created_at) VALUES (?, ?, ?, 'PROCTOR', TRUE,?, CURRENT_TIMESTAMP) RETURNING id`,
                  [rawNameClean, email, defaultPassHash,targetDeptId]
                );
                const userId = insertUser.insertId;

                const [insertProctor] = await conn.query(
                  `INSERT INTO proctors (user_id, full_name, normalized_name, designation, department, is_active, created_at)
                   VALUES (?, ?, ?, 'Faculty Proctor', (SELECT code FROM departments WHERE id=?), TRUE, CURRENT_TIMESTAMP) RETURNING id`,
                  [userId, rawNameClean, normName,targetDeptId]
                );
                finalProctorId = insertProctor.insertId;

                await conn.query(
                  `INSERT INTO proctor_aliases (proctor_id, alias_normalized) VALUES (?, ?) ON CONFLICT (alias_normalized) DO NOTHING`,
                  [finalProctorId, normName]
                );
              }

              if (finalProctorId) {
                createdProctors.set(normName, finalProctorId);
              }
            }
          }
        }

        const studentSection = student.section || 'A';
        const [existingStudentRows] = await conn.query(
          'SELECT id, leetcode_username, profile_link FROM students WHERE roll_number = ? LIMIT 1',
          [student.roll_number]
        );
        const existingStudent = existingStudentRows[0] || null;

        const [insertResult] = await conn.query(
          `INSERT INTO students 
            (roll_number, name, year_of_study, section, placement_status, leetcode_username, profile_link, department_id, sync_status, proctor_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
           ON CONFLICT (roll_number) DO UPDATE SET
            name = EXCLUDED.name,
            year_of_study = EXCLUDED.year_of_study,
            section = EXCLUDED.section,
            placement_status = EXCLUDED.placement_status,
            leetcode_username = EXCLUDED.leetcode_username,
            profile_link = EXCLUDED.profile_link,
            proctor_id = COALESCE(EXCLUDED.proctor_id, students.proctor_id),
            department_id = EXCLUDED.department_id WHERE students.department_id=EXCLUDED.department_id
           RETURNING id`,
          [student.roll_number, student.name, student.year_of_study, studentSection, student.placement_status, student.leetcode_username, student.profile_link, targetDeptId, student.sync_status, finalProctorId]
        );

        const studentId = insertResult[0]?.id;
        if (!studentId) { failedCount++; continue; }

        if (studentId && existingStudent) {
          await idHistoryService.recordLeetcodeIdChange(conn, {
            studentId,
            oldUsername: existingStudent.leetcode_username,
            newUsername: student.leetcode_username,
            oldProfileLink: existingStudent.profile_link,
            newProfileLink: student.profile_link,
            changedBy: uploadedBy || null,
            source: 'excel_import',
          });
        }

        if (studentId) {
          await conn.query(
            `INSERT INTO leetcode_stats (student_id, total_solved, easy_solved, medium_solved, hard_solved, updated_at)
             VALUES (?, 0, 0, 0, 0, CURRENT_TIMESTAMP)
             ON CONFLICT (student_id) DO NOTHING`,
            [studentId]
          );
        }

        // If this came from unmatched and they assigned a proctor, save the alias
        if (student.raw_proctor_name && finalProctorId) {
            const norm = normalizeProctorName(student.raw_proctor_name);
            await conn.query(`INSERT INTO proctor_aliases (proctor_id, alias_normalized) VALUES (?, ?) ON CONFLICT (alias_normalized) DO NOTHING`, [finalProctorId, norm]);
        }

        successfulCount++;
      } catch (stErr) {
        console.error('Error committing student row:', stErr);
        failedCount++;
      }
    }
    
    // Record upload history / logs
    await conn.query(
      `INSERT INTO import_logs (uploaded_by, file_name, total, mapped, unmatched, errors, created_at)
       VALUES (?, ?, ?, ?, ?, ?, NOW())`,
      [uploadedBy, fileName || 'Manual Commit', allStudents.length, mapped?.length || 0, unmatched?.length || 0, failedCount]
    );

    await conn.commit();
    res.json({ success: true, successfulCount, failedCount });
  } catch (txErr) {
    await conn.rollback();
    next(txErr);
  } finally {
    conn.release();
  }
}

async function getUploadHistory(req, res, next) {
  try {
    let query = `
      SELECT uh.id, uh.file_name, uh.year_of_study, uh.total_records, uh.successful_records,
             uh.failed_records, uh.error_report, uh.created_at,
             d.name AS department_name, d.code AS department_code
      FROM upload_history uh
      LEFT JOIN departments d ON uh.department_id = d.id
    `;
    const params = [];

    if (!req.scope.isGlobal && req.scope.userDepartmentId) {
      query += ' WHERE uh.department_id = ?';
      params.push(req.scope.userDepartmentId);
    }

    query += ' ORDER BY uh.created_at DESC LIMIT 50';

    const [history] = await pool.query(query, params);
    res.json(history);
  } catch (err) {
    next(err);
  }
}

async function downloadTemplate(req, res, next) {
  try {
    const buffer = excelService.generateSampleTemplateExcel();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="Student_Roster_Template.xlsx"');
    res.send(buffer);
  } catch (err) {
    next(err);
  }
}

module.exports = {
  uploadStudents,
  commitUpload,
  getUploadHistory,
  downloadTemplate
};

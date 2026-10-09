const mysql = require('mysql2/promise');
const fs = require('fs');
const path = require('path');

async function main() {
  const conn = await mysql.createConnection({
    host: 'localhost',
    port: 3306,
    user: 'root',
    password: 'Sabari@5143',
    database: 'leetcode_tracker'
  });

  // Load student data
  const students = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'students_4th_year.json'), 'utf-8'));
  console.log(`Found ${students.length} students to restore.\n`);

  // Get proctors for round-robin assignment
  const [proctors] = await conn.query('SELECT id, full_name FROM proctors WHERE is_active = 1 ORDER BY id');
  console.log(`Found ${proctors.length} proctors for assignment.\n`);

  // Get department ID
  const [depts] = await conn.query('SELECT id FROM departments LIMIT 1');
  const deptId = depts.length > 0 ? depts[0].id : null;

  let created = 0;
  let failed = 0;

  for (let i = 0; i < students.length; i++) {
    const s = students[i];
    if (!s.regNo || !s.username || !s.name) {
      failed++;
      continue;
    }

    // Round-robin assign proctors
    const proctor = proctors.length > 0 ? proctors[i % proctors.length] : null;
    const profileUrl = s.profileUrl || s.url || `https://leetcode.com/u/${s.username}/`;

    try {
      const [result] = await conn.query(
        `INSERT INTO students (roll_number, name, year_of_study, placement_status, leetcode_username, profile_link, department_id, sync_status, proctor_id, created_at)
         VALUES (?, ?, 4, 'Placement', ?, ?, ?, 'Pending', ?, NOW())
         ON DUPLICATE KEY UPDATE
           name = VALUES(name),
           leetcode_username = VALUES(leetcode_username),
           profile_link = VALUES(profile_link),
           proctor_id = COALESCE(VALUES(proctor_id), proctor_id)`,
        [s.regNo, s.name, s.username, profileUrl, deptId, proctor ? proctor.id : null]
      );

      const studentId = result.insertId || null;

      // Also create leetcode_stats row if new
      if (studentId) {
        await conn.query(
          `INSERT IGNORE INTO leetcode_stats (student_id, total_solved, easy_solved, medium_solved, hard_solved, updated_at)
           VALUES (?, 0, 0, 0, 0, NOW())`,
          [studentId]
        );
      }

      created++;
      if (created % 20 === 0) console.log(`  ...restored ${created} students`);
    } catch (err) {
      console.error(`  ✗ Failed: ${s.regNo} (${s.name}): ${err.message.slice(0, 80)}`);
      failed++;
    }
  }

  console.log(`\n✅ Restore complete!`);
  console.log(`   Created/Updated: ${created}`);
  console.log(`   Failed: ${failed}`);

  // Verify
  const [count] = await conn.query('SELECT COUNT(*) AS cnt FROM students');
  console.log(`\n   Total students now in DB: ${count[0].cnt}`);

  await conn.end();
}

main().catch(err => { console.error(err); process.exit(1); });

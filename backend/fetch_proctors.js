const mysql = require('mysql2/promise');

async function main() {
  const conn = await mysql.createConnection({
    host: 'localhost',
    port: 3306,
    user: 'root',
    password: 'Sabari@5143',
    database: 'leetcode_tracker'
  });

  console.log('\n===== USERS WITH PROCTOR / HOD ROLE =====\n');
  const [users] = await conn.query(
    `SELECT id, name, email, role, is_active, department_id, created_at
     FROM users
     WHERE role IN ('PROCTOR', 'HOD')
     ORDER BY role, name ASC`
  );
  console.table(users);
  console.log(`\nTotal: ${users.length}`);

  console.log('\n===== STUDENTS PER USER (proctor_id in students table) =====\n');
  const [counts] = await conn.query(
    `SELECT s.proctor_id, u.name AS proctor_name, u.email, COUNT(s.id) AS student_count
     FROM students s
     LEFT JOIN users u ON s.proctor_id = u.id
     WHERE s.proctor_id IS NOT NULL
     GROUP BY s.proctor_id, u.name, u.email
     ORDER BY student_count DESC`
  );
  if (counts.length > 0) {
    console.table(counts);
  } else {
    console.log('No students are assigned to any proctor yet.');
  }

  // Check if proctors table exists and its structure
  console.log('\n===== PROCTORS TABLE STRUCTURE =====\n');
  const [cols] = await conn.query(`DESCRIBE proctors`);
  console.table(cols);

  await conn.end();
}

main().catch(err => { console.error(err); process.exit(1); });

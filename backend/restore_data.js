const mysql = require('mysql2/promise');
const bcrypt = require('bcrypt');

async function main() {
  const conn = await mysql.createConnection({
    host: 'localhost',
    port: 3306,
    user: 'root',
    password: 'Sabari@5143',
    database: 'leetcode_tracker'
  });

  // Create HOD account
  const hodHash = await bcrypt.hash('rajasekaran', 10);
  const [existing] = await conn.query('SELECT id FROM users WHERE email = ?', ['rajasekaran@nandhaengg.org']);
  if (existing.length === 0) {
    await conn.query(
      `INSERT INTO users (name, email, password_hash, role, is_active, department_id) 
       VALUES (?, ?, ?, 'HOD', TRUE, 1)`,
      ['Dr. T. Rajasekaran', 'rajasekaran@nandhaengg.org', hodHash]
    );
    console.log('✓ HOD created: Dr. T. Rajasekaran (rajasekaran@nandhaengg.org)');
  } else {
    console.log('HOD already exists.');
  }

  // Verify all data
  console.log('\n===== ALL USERS =====\n');
  const [users] = await conn.query('SELECT id, name, email, role, is_active FROM users ORDER BY id');
  console.table(users);

  console.log('\n===== ALL PROCTORS =====\n');
  const [proctors] = await conn.query('SELECT id, full_name, designation, department, user_id, is_active FROM proctors ORDER BY id');
  console.table(proctors);

  console.log('\n===== STUDENT COUNT =====\n');
  const [students] = await conn.query('SELECT COUNT(*) AS cnt FROM students');
  console.log('Students:', students[0].cnt);

  await conn.end();
}

main().catch(err => { console.error(err); process.exit(1); });

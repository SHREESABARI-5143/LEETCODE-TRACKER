const pool = require('../src/config/db');

async function runPostgresIntegrationTests() {
  console.log('====================================================');
  console.log('     RUNNING BACKEND POSTGRESQL INTEGRATION TESTS   ');
  console.log('====================================================\n');

  let passed = 0;
  let failed = 0;

  function assert(condition, message) {
    if (condition) {
      console.log(`  [PASS] ${message}`);
      passed++;
    } else {
      console.error(`  [FAIL] ${message}`);
      failed++;
    }
  }

  try {
    // 1. Verify DB Connection & Migrations
    console.log('Test Suite 1: PostgreSQL Migration & Schema Validation');
    await pool.runMigrations();
    assert(true, 'PostgreSQL connection and idempotent migrations executed cleanly.');

    // 2. Test Departments Endpoint Data Flow
    console.log('\nTest Suite 2: Departments Table Data Flow');
    const [deptRows] = await pool.query('SELECT * FROM departments LIMIT 1');
    assert(deptRows.length > 0, 'Departments records exist in PostgreSQL database.');
    if (deptRows.length > 0) {
      const dept = deptRows[0];
      assert(dept.id !== undefined, 'Department id column returned.');
      assert(dept.name !== undefined, 'Department name column returned.');
      assert(dept.code !== undefined, 'Department code column returned.');
      assert(dept.created_at !== undefined, 'Department created_at column returned.');
    }

    // 3. Test Users Table Data Flow
    console.log('\nTest Suite 3: Users Table Data Flow');
    const [userRows] = await pool.query('SELECT * FROM users LIMIT 1');
    assert(userRows.length > 0, 'Users records exist in PostgreSQL database.');
    if (userRows.length > 0) {
      const u = userRows[0];
      assert(u.id !== undefined, 'User id column returned.');
      assert(u.name !== undefined, 'User name column returned.');
      assert(u.email !== undefined, 'User email column returned.');
      assert(u.password_hash !== undefined, 'User password_hash column returned.');
      assert(u.role !== undefined, 'User role column returned.');
      assert(u.is_active !== undefined, 'User is_active column returned.');
      assert(u.created_at !== undefined, 'User created_at column returned.');
    }

    // 4. Test Proctors Table Data Flow
    console.log('\nTest Suite 4: Proctors Table Data Flow');
    const [proctorRows] = await pool.query('SELECT * FROM proctors LIMIT 1');
    assert(proctorRows.length > 0, 'Proctors records exist in PostgreSQL database.');
    if (proctorRows.length > 0) {
      const p = proctorRows[0];
      assert(p.id !== undefined, 'Proctor id column returned.');
      assert(p.user_id !== undefined, 'Proctor user_id column returned.');
      assert(p.full_name !== undefined, 'Proctor full_name column returned.');
      assert(p.normalized_name !== undefined, 'Proctor normalized_name column returned.');
      assert(p.designation !== undefined, 'Proctor designation column returned.');
      assert(p.department !== undefined, 'Proctor department column returned.');
      assert(p.is_active !== undefined, 'Proctor is_active column returned.');
    }

    // 5. Test Students & LeetCode Stats Data Flow
    console.log('\nTest Suite 5: Students & LeetCode Stats Table Data Flow');
    const [studentRows] = await pool.query(`
      SELECT s.*, ls.total_solved, ls.easy_solved, ls.medium_solved, ls.hard_solved,
             ls.ranking, ls.contest_rating, ls.contest_global_rank, ls.daily_solved,
             ls.weekly_solved, ls.monthly_solved, ls.last_fetch_status, ls.last_fetch_error
      FROM students s
      LEFT JOIN leetcode_stats ls ON s.id = ls.student_id
      LIMIT 1
    `);
    assert(studentRows.length > 0, 'Student records exist in PostgreSQL database.');
    if (studentRows.length > 0) {
      const s = studentRows[0];
      assert(s.id !== undefined, 'Student id column returned.');
      assert(s.roll_number !== undefined, 'Student roll_number column returned.');
      assert(s.name !== undefined, 'Student name column returned.');
      assert(s.year_of_study !== undefined, 'Student year_of_study column returned.');
      assert(s.placement_status !== undefined, 'Student placement_status column returned.');
      assert(s.leetcode_username !== undefined, 'Student leetcode_username column returned.');
      assert(s.profile_link !== undefined, 'Student profile_link column returned.');
      assert(s.sync_status !== undefined, 'Student sync_status column returned.');
      assert(s.last_synced_at !== undefined, 'Student last_synced_at column returned.');
      assert(s.total_solved !== undefined, 'LeetcodeStats total_solved column returned.');
      assert(s.easy_solved !== undefined, 'LeetcodeStats easy_solved column returned.');
      assert(s.medium_solved !== undefined, 'LeetcodeStats medium_solved column returned.');
      assert(s.hard_solved !== undefined, 'LeetcodeStats hard_solved column returned.');
    }

    // 6. Test Ranking Snapshots Data Flow
    console.log('\nTest Suite 6: Ranking Snapshots Table Data Flow');
    const [snapRows] = await pool.query('SELECT * FROM ranking_snapshots LIMIT 1');
    assert(snapRows.length > 0, 'Ranking snapshots records exist in PostgreSQL database.');
    if (snapRows.length > 0) {
      const snap = snapRows[0];
      assert(snap.id !== undefined, 'Snapshot id column returned.');
      assert(snap.student_id !== undefined, 'Snapshot student_id column returned.');
      assert(snap.snapshot_date !== undefined, 'Snapshot snapshot_date column returned.');
      assert(snap.total_solved !== undefined, 'Snapshot total_solved column returned.');
    }

    // 7. Test Question Lists & Question Items Data Flow
    console.log('\nTest Suite 7: Question Lists & Question Items Data Flow');
    const [qListRows] = await pool.query('SELECT * FROM question_lists LIMIT 1');
    assert(qListRows.length >= 0, 'Question lists table query executed successfully.');
    
    // 8. Test Upload History & Import Logs Data Flow
    console.log('\nTest Suite 8: Upload History & Import Logs Table Data Flow');
    const [uploadRows] = await pool.query('SELECT * FROM upload_history LIMIT 1');
    assert(uploadRows.length >= 0, 'Upload history query executed successfully.');
    const [importLogRows] = await pool.query('SELECT * FROM import_logs LIMIT 1');
    assert(importLogRows.length >= 0, 'Import logs query executed successfully.');

    // 9. Test Proctor Assignment History
    console.log('\nTest Suite 9: Proctor Assignment History Data Flow');
    const [assignRows] = await pool.query('SELECT * FROM proctor_assignment_history LIMIT 1');
    assert(assignRows.length >= 0, 'Proctor assignment history query executed successfully.');

    // 10. Test Dashboard Analytics & Daily Ranking Top Movers Queries
    console.log('\nTest Suite 10: Dashboard Analytics & Daily Ranking Top Movers');
    const rankingSnapshotService = require('../src/services/rankingSnapshotService');
    const analyticsService = require('../src/services/analyticsService');
    
    const topMovers = await rankingSnapshotService.getTopMovers(null, 5);
    assert(Array.isArray(topMovers), 'getTopMovers returns an array in PostgreSQL.');
    
    const overviewData = await analyticsService.getOverallReport({ isGlobal: true, buildStudentWhere: () => ({ whereSql: '', params: [] }) });
    assert(overviewData !== null && overviewData !== undefined, 'getOverallReport returns dashboard overview stats in PostgreSQL.');

    const yearWiseData = await analyticsService.getYearWiseReport({ isGlobal: true, buildStudentWhere: () => ({ whereSql: '', params: [] }) });
    assert(Array.isArray(yearWiseData), 'getYearWiseReport returns year-wise stats array in PostgreSQL.');

    const deptCompData = await analyticsService.getDepartmentComparisonReport();
    assert(Array.isArray(deptCompData), 'getDepartmentComparisonReport returns department array in PostgreSQL.');

    console.log('\n====================================================');
    console.log(`  BACKEND TESTS COMPLETED: ${passed} PASSED, ${failed} FAILED`);
    console.log('====================================================\n');

    if (failed > 0) process.exit(1);
  } catch (err) {
    console.error('Fatal backend integration test error:', err);
    process.exit(1);
  } finally {
    process.exit(0);
  }
}

runPostgresIntegrationTests();

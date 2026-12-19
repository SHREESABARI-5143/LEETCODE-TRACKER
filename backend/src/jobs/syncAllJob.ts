import pool from '../config/db';
import syncEngine from '../services/syncEngine';

async function runFullSyncAll() {
  console.log('======================================================');
  console.log('   CodeTrack Full College Account Re-sync & Auto-Heal  ');
  console.log('======================================================');
  
  const [students] = await pool.query(
    `SELECT id, name, roll_number, leetcode_username 
     FROM students 
     WHERE leetcode_username IS NOT NULL AND leetcode_username != ''`
  );

  console.log(`Found ${students.length} student accounts. Starting multi-worker sync...`);

  const startTime = Date.now();
  const result = await syncEngine.executeBatchSync(
    students,
    null,
    (completed: number, total: number, succeeded: number, failed: number) => {
      if (completed % 50 === 0 || completed === total) {
        const pct = ((completed / total) * 100).toFixed(1);
        console.log(`[Progress] ${completed}/${total} (${pct}%) — ${succeeded} OK, ${failed} failed`);
      }
    }
  );

  const durationSec = ((Date.now() - startTime) / 1000).toFixed(2);
  console.log(`\n[SUCCESS] Full re-sync completed in ${durationSec}s!`);
  console.log(`Total Accounts Processed: ${result.total}`);
  console.log(`Successfully Updated:     ${result.successful}`);
  console.log(`Failed/Skipped:           ${result.failed}`);

  process.exit(0);
}

runFullSyncAll().catch(err => {
  console.error('[ERROR] Full re-sync failed:', err);
  process.exit(1);
});

const baselineService = require('../services/baselineService');
const cronSync = require('./cronSync');

async function runRollover() {
  const isDryRun = process.argv.includes('--dry-run');

  console.log(`\n======================================================`);
  console.log(`   CodeTrack 05:31 AM IST Rollover Runner`);
  console.log(`   Mode: ${isDryRun ? 'DRY RUN (Preview Only)' : 'LIVE EXECUTION'}`);
  console.log(`======================================================\n`);

  try {
    const result = await baselineService.executeFullRolloverSequence(isDryRun);
    console.log('\nRollover Result:', JSON.stringify(result, null, 2));

    if (!isDryRun) {
      console.log('\nExecuting post-rollover morning batch sync across all student accounts...');
      await cronSync.runScheduledSync();
    }

    console.log('\nRollover process completed successfully.\n');
    process.exit(0);
  } catch (err) {
    console.error('\nError executing rollover job:', err);
    process.exit(1);
  }
}

runRollover();

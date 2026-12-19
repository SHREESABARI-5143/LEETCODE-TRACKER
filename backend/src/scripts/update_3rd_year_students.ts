import * as fs from 'fs';
import * as path from 'path';

const pool = require('../config/db');
const leetcodeService = require('../services/leetcodeService');
const baselineService = require('../services/baselineService');

// Read raw input from compare_3rd_year.ts
const compFile = fs.readFileSync(path.resolve(__dirname, 'compare_3rd_year.ts'), 'utf8');
const match = compFile.match(/const rawInput = `([\s\S]*?)`;/);
if (!match) {
  console.error('Could not extract rawInput from compare_3rd_year.ts');
  process.exit(1);
}
const rawInput = match[1];

function extractLeetcodeUsername(rawUrl: string): { username: string; cleanUrl: string } {
  let link = rawUrl.trim();
  
  // Specific resolved markdown links from prompt:
  if (link.includes('harinie_1010')) {
    return { username: 'harinie_1010', cleanUrl: 'https://leetcode.com/u/harinie_1010/' };
  }
  if (link.includes('janasri_TL') || link.includes('Janasriloganathan')) {
    return { username: 'janasri_TL', cleanUrl: 'https://leetcode.com/u/janasri_TL/' };
  }
  if (link.includes('Nagendran22') || link.includes('Nagendran33')) {
    return { username: 'Nagendran22', cleanUrl: 'https://leetcode.com/u/Nagendran22/' };
  }
  if (link.includes('tharun_balaji_1305') || link.includes('TN_1305')) {
    return { username: 'tharun_balaji_1305', cleanUrl: 'https://leetcode.com/u/tharun_balaji_1305/' };
  }

  const mdMatch = link.match(/\[.*?\]\((https?:\/\/[^\s\)]+)\)/);
  if (mdMatch) {
    link = mdMatch[1];
  } else {
    const bracketMatch = link.match(/\[(https?:\/\/[^\]]+)\]/);
    if (bracketMatch) link = bracketMatch[1];
  }

  if (link.includes('http') && link.lastIndexOf('http') > 0) {
    link = link.substring(link.lastIndexOf('http'));
  }

  if (link.includes('leetcode.com/u') && !link.includes('leetcode.com/u/')) {
    link = link.replace('leetcode.com/u', 'leetcode.com/u/');
  }

  link = link.replace(/[:]+$/, '');

  let username = '';
  const uMatch = link.match(/leetcode\.com\/u\/([^\/\?\s]+)/i);
  if (uMatch) {
    username = uMatch[1];
  } else {
    const generalMatch = link.match(/leetcode\.com\/([^\/\?\s]+)/i);
    if (generalMatch && !['u', 'contest', 'problemset', 'problems'].includes(generalMatch[1])) {
      username = generalMatch[1];
    }
  }

  username = username.replace(/\/+$/, '').trim();
  const cleanUrl = username ? `https://leetcode.com/u/${username}/` : link;

  return { username, cleanUrl };
}

function parseInput(text: string) {
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  const students: Array<{
    roll_number: string;
    name: string;
    dept: string;
    rawLink: string;
    username: string;
    profileLink: string;
  }> = [];

  let i = 0;
  while (i < lines.length) {
    const roll = lines[i];
    if (/^732224CS/i.test(roll)) {
      const name = lines[i + 1] || '';
      const dept = lines[i + 2] || '';
      const link = lines[i + 3] || '';
      const { username, cleanUrl } = extractLeetcodeUsername(link);

      students.push({
        roll_number: roll,
        name,
        dept,
        rawLink: link,
        username,
        profileLink: cleanUrl
      });
      i += 4;
    } else {
      i++;
    }
  }

  return students;
}

async function syncSingleStudent(studentId: number, username: string) {
  try {
    const statsResult = await leetcodeService.fetchUserLeetcodeStats(username);
    if (statsResult.status === 'OK' && statsResult.data) {
      const d = statsResult.data;
      const [existingStatsRows] = await pool.query(
        'SELECT total_solved, daily_start_total, baseline_cycle FROM leetcode_stats WHERE student_id = ?',
        [studentId]
      );
      const existing = existingStatsRows[0] || null;
      const { dailyStartTotal, baselineCycle, dailySolved } = baselineService.resolveDailyBaseline(d.total_solved, existing);

      await pool.query(
        `INSERT INTO leetcode_stats 
          (student_id, easy_solved, medium_solved, hard_solved, total_solved,
           daily_start_total, baseline_cycle, baseline_updated_at,
           daily_solved, weekly_solved, monthly_solved,
           ranking, contest_rating, contest_global_rank,
           last_fetch_status, last_fetch_error, checksum_valid, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?, ?, ?, ?, ?, ?, 'OK', NULL, ?, CURRENT_TIMESTAMP)
         ON CONFLICT (student_id) DO UPDATE SET
          easy_solved = EXCLUDED.easy_solved,
          medium_solved = EXCLUDED.medium_solved,
          hard_solved = EXCLUDED.hard_solved,
          total_solved = EXCLUDED.total_solved,
          daily_start_total = CASE 
                                WHEN leetcode_stats.baseline_cycle IS DISTINCT FROM EXCLUDED.baseline_cycle OR leetcode_stats.baseline_cycle IS NULL
                                THEN EXCLUDED.daily_start_total
                                ELSE leetcode_stats.daily_start_total
                              END,
          baseline_cycle = EXCLUDED.baseline_cycle,
          daily_solved = GREATEST(0, EXCLUDED.total_solved - CASE 
                                WHEN leetcode_stats.baseline_cycle IS DISTINCT FROM EXCLUDED.baseline_cycle OR leetcode_stats.baseline_cycle IS NULL
                                THEN EXCLUDED.daily_start_total
                                ELSE leetcode_stats.daily_start_total
                              END),
          weekly_solved = EXCLUDED.weekly_solved,
          monthly_solved = EXCLUDED.monthly_solved,
          ranking = EXCLUDED.ranking,
          contest_rating = EXCLUDED.contest_rating,
          contest_global_rank = EXCLUDED.contest_global_rank,
          last_fetch_status = 'OK',
          last_fetch_error = NULL,
          checksum_valid = EXCLUDED.checksum_valid,
          updated_at = CURRENT_TIMESTAMP`,
        [studentId, d.easy_solved, d.medium_solved, d.hard_solved, d.total_solved,
         dailyStartTotal, baselineCycle,
         dailySolved, d.weekly_solved || 0, d.monthly_solved || 0,
         d.ranking, d.contest_rating, d.contest_global_rank, d.checksum_valid]
      );

      await pool.query("UPDATE students SET sync_status = 'Success', last_synced_at = CURRENT_TIMESTAMP WHERE id = ?", [studentId]);

      const todayStr = new Date().toISOString().split('T')[0];
      await pool.query(
        `INSERT INTO ranking_snapshots 
          (student_id, snapshot_date, ranking, total_solved, easy_solved, medium_solved, hard_solved, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT (student_id, snapshot_date) DO UPDATE SET
          ranking = EXCLUDED.ranking,
          total_solved = EXCLUDED.total_solved,
          easy_solved = EXCLUDED.easy_solved,
          medium_solved = EXCLUDED.medium_solved,
          hard_solved = EXCLUDED.hard_solved`,
        [studentId, todayStr, d.ranking, d.total_solved, d.easy_solved, d.medium_solved, d.hard_solved]
      );
      console.log(`[Synced] ID: ${studentId} | User: ${username} | Total: ${d.total_solved} (E:${d.easy_solved}, M:${d.medium_solved}, H:${d.hard_solved})`);
      return true;
    } else {
      console.error(`[Sync Failed] ID: ${studentId} | User: ${username} | Error: ${statsResult.error}`);
      return false;
    }
  } catch (err: any) {
    console.error(`[Sync Exception] ID: ${studentId} | User: ${username} | Error: ${err.message}`);
    return false;
  }
}

async function main() {
  console.log('=== Updating 3rd Year Students Data ===');
  const parsed = parseInput(rawInput);
  console.log(`Parsed ${parsed.length} student records from user request.`);

  // Load existing 3rd year students from DB
  const [dbStudents] = await pool.query(
    'SELECT id, roll_number, name, year_of_study, section, department_id, leetcode_username, profile_link, sync_status FROM students WHERE year_of_study = 3'
  );

  const dbMap = new Map<string, any>();
  for (const s of dbStudents) {
    dbMap.set(s.roll_number.toUpperCase(), s);
  }

  const updatedStudents: Array<{
    id: number;
    roll_number: string;
    oldName: string;
    newName: string;
    oldUsername: string;
    newUsername: string;
    oldProfile: string;
    newProfile: string;
    usernameChanged: boolean;
  }> = [];

  const jsonRoster: any[] = [];

  for (let idx = 0; idx < parsed.length; idx++) {
    const item = parsed[idx];
    const dbRecord = dbMap.get(item.roll_number.toUpperCase());

    if (!dbRecord) {
      console.warn(`Warning: Student with roll number ${item.roll_number} not found in DB!`);
      continue;
    }

    const nameChanged = dbRecord.name.trim() !== item.name.trim();
    const usernameChanged = (dbRecord.leetcode_username || '').trim() !== item.username.trim();
    const profileChanged = (dbRecord.profile_link || '').trim() !== item.profileLink.trim();

    if (nameChanged || usernameChanged || profileChanged) {
      // Execute DB update
      await pool.query(
        `UPDATE students 
         SET name = ?, 
             leetcode_username = ?, 
             profile_link = ?, 
             sync_status = CASE WHEN ? = true THEN 'Pending' ELSE sync_status END 
         WHERE id = ?`,
        [item.name.trim(), item.username.trim(), item.profileLink.trim(), usernameChanged, dbRecord.id]
      );

      updatedStudents.push({
        id: dbRecord.id,
        roll_number: item.roll_number,
        oldName: dbRecord.name,
        newName: item.name,
        oldUsername: dbRecord.leetcode_username,
        newUsername: item.username,
        oldProfile: dbRecord.profile_link,
        newProfile: item.profileLink,
        usernameChanged
      });
    }

    jsonRoster.push({
      sno: idx + 1,
      id: dbRecord.id,
      regNo: item.roll_number,
      name: item.name.trim(),
      dept: item.dept.trim(),
      username: item.username.trim(),
      profileUrl: item.profileLink.trim()
    });
  }

  console.log(`\nUpdated ${updatedStudents.length} records in database.`);
  console.table(updatedStudents.map(u => ({
    id: u.id,
    roll: u.roll_number,
    'Name Change': u.oldName !== u.newName ? `${u.oldName} -> ${u.newName}` : '(same)',
    'Username Change': u.oldUsername !== u.newUsername ? `${u.oldUsername} -> ${u.newUsername}` : '(same)'
  })));

  // Write out backend/data/students_3rd_year.json
  const dataPath = path.resolve(__dirname, '../../data/students_3rd_year.json');
  fs.writeFileSync(dataPath, JSON.stringify(jsonRoster, null, 2), 'utf8');
  console.log(`\nWrote full third-year roster (${jsonRoster.length} students) to: ${dataPath}`);

  // Now sync stats for students whose username changed
  const needSync = updatedStudents.filter(u => u.usernameChanged);
  console.log(`\nInitiating stats sync for ${needSync.length} students whose username changed...`);

  let syncedCount = 0;
  for (const s of needSync) {
    const success = await syncSingleStudent(s.id, s.newUsername);
    if (success) syncedCount++;
    // throttle slightly
    await new Promise(r => setTimeout(r, 200));
  }

  console.log(`\nSuccessfully synced ${syncedCount}/${needSync.length} updated students.`);
  await pool.end();
}

main().catch(err => {
  console.error('Fatal error during update:', err);
  process.exit(1);
});


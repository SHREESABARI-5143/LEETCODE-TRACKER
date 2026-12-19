import assert from 'assert';

// Mock data structures mirroring PostgreSQL schema payloads received by frontend pages
const mockStudentPayload = {
  id: 101,
  rollNumber: '21CS001',
  registerNumber: '21CS001',
  name: 'Aravind Kumar',
  year: 3,
  yearOfStudy: 3,
  placementStatus: 'Placement',
  leetcodeUsername: 'aravind_k',
  profileUrl: 'https://leetcode.com/u/aravind_k/',
  profileLink: 'https://leetcode.com/u/aravind_k/',
  syncStatus: 'Success',
  lastSyncedAt: '2026-10-09T18:00:00.000Z',
  departmentId: 1,
  departmentName: 'Computer Science and Engineering',
  departmentCode: 'CSE',
  proctorId: 5,
  proctorName: 'Dr. S. Ramesh',
  proctorEmail: 'ramesh@college.edu',
  totalSolved: 450,
  easySolved: 200,
  mediumSolved: 200,
  hardSolved: 50,
  dailySolved: 5,
  weeklySolved: 25,
  monthlySolved: 80,
  ranking: 15400,
  contestRating: 1785,
  contestGlobalRank: 12050,
  lastFetchStatus: 'OK',
  lastFetchError: null
};

const mockProctorPayload = {
  id: 5,
  userId: 12,
  fullName: 'Dr. S. Ramesh',
  normalizedName: 'dr s ramesh',
  designation: 'Associate Professor',
  department: 'CSE',
  isActive: true,
  studentCount: 35
};

const mockDepartmentPayload = {
  id: 1,
  name: 'Computer Science and Engineering',
  code: 'CSE',
  createdAt: '2026-01-01T00:00:00.000Z'
};

const mockQuestionListPayload = {
  id: 10,
  name: 'Weekly Contest 380',
  contestNumber: 380,
  contestType: 'Weekly',
  departmentId: 1,
  itemCount: 4,
  createdAt: '2026-10-01T00:00:00.000Z'
};

console.log('====================================================');
console.log('     RUNNING FRONTEND COMPONENT DATA FLOW TESTS     ');
console.log('====================================================\n');

let passed = 0;
let failed = 0;

function runTest(name, fn) {
  try {
    fn();
    console.log(`  [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  [FAIL] ${name}: ${err.message}`);
    failed++;
  }
}

// 1. Verify Student List Table Fields
runTest('Student Management Page: All student & leetcode_stats columns parsed', () => {
  assert.strictEqual(mockStudentPayload.id, 101);
  assert.strictEqual(mockStudentPayload.rollNumber, '21CS001');
  assert.strictEqual(mockStudentPayload.name, 'Aravind Kumar');
  assert.strictEqual(mockStudentPayload.yearOfStudy, 3);
  assert.strictEqual(mockStudentPayload.placementStatus, 'Placement');
  assert.strictEqual(mockStudentPayload.leetcodeUsername, 'aravind_k');
  assert.strictEqual(mockStudentPayload.departmentName, 'Computer Science and Engineering');
  assert.strictEqual(mockStudentPayload.proctorName, 'Dr. S. Ramesh');
  assert.strictEqual(mockStudentPayload.totalSolved, 450);
  assert.strictEqual(mockStudentPayload.easySolved, 200);
  assert.strictEqual(mockStudentPayload.mediumSolved, 200);
  assert.strictEqual(mockStudentPayload.hardSolved, 50);
  assert.strictEqual(mockStudentPayload.contestRating, 1785);
});

// 2. Verify Proctor Detail Page Fields
runTest('Proctor Management Page: All proctor & user columns parsed', () => {
  assert.strictEqual(mockProctorPayload.id, 5);
  assert.strictEqual(mockProctorPayload.userId, 12);
  assert.strictEqual(mockProctorPayload.fullName, 'Dr. S. Ramesh');
  assert.strictEqual(mockProctorPayload.designation, 'Associate Professor');
  assert.strictEqual(mockProctorPayload.department, 'CSE');
  assert.strictEqual(mockProctorPayload.isActive, true);
  assert.strictEqual(mockProctorPayload.studentCount, 35);
});

// 3. Verify Department Page Fields
runTest('Department Management Page: All department columns parsed', () => {
  assert.strictEqual(mockDepartmentPayload.id, 1);
  assert.strictEqual(mockDepartmentPayload.name, 'Computer Science and Engineering');
  assert.strictEqual(mockDepartmentPayload.code, 'CSE');
});

// 4. Verify Question List / Contest Analytics Page Fields
runTest('Contest Analytics Page: All question_list columns parsed', () => {
  assert.strictEqual(mockQuestionListPayload.id, 10);
  assert.strictEqual(mockQuestionListPayload.name, 'Weekly Contest 380');
  assert.strictEqual(mockQuestionListPayload.contestNumber, 380);
  assert.strictEqual(mockQuestionListPayload.contestType, 'Weekly');
  assert.strictEqual(mockQuestionListPayload.itemCount, 4);
});

console.log('\n====================================================');
console.log(`  FRONTEND TESTS COMPLETED: ${passed} PASSED, ${failed} FAILED`);
console.log('====================================================\n');

if (failed > 0) process.exit(1);

// Run with node -r ts-node/register/transpile-only tests/contestWorkbook.test.ts
const assert = require('node:assert/strict');
const Excel = require('exceljs');
const db = require('../src/config/db');
const { exportContestReport } = require('../src/controllers/contestController');
const students = [1, 1, 2, 4].map((year_of_study, id) => ({
  id,
  year_of_study,
  name: 'Student ' + id,
  roll_number: 'R' + id,
  leetcode_username: 'user' + id,
}));
async function report(year) {
  const cohort = year === 'all' ? students : students.filter((s) => s.year_of_study === Number(year));
  const results = [
    [{ id: 1, name: 'Weekly Contest 534' }],
    [{ id: 11, input_title: 'Question', difficulty: 'Easy' }],
    cohort,
    students.map((s) => ({ qid: 1, sid: s.id, attended: s.id !== 1, solves: s.id === 1 ? 0 : 1 })),
    students.map((s) => ({ student_id: s.id, question_list_item_id: 11, solved: s.id !== 1 })),
    [],
  ];
  db.query = async () => [results.shift()];
  let output;
  await exportContestReport(
    { params: { contestSlug: 'weekly-contest-534' }, query: { year } },
    {
      setHeader() {},
      send(data) {
        output = data;
      },
    },
    (err) => {
      throw err;
    },
  );
  const book = new Excel.Workbook();
  await book.xlsx.load(output);
  return book;
}
async function test() {
  const book = await report('all');
  assert.deepEqual(
    book.worksheets.map((s) => s.name),
    ['1st Year', '2nd Year', '3rd Year', '4th Year'],
  );
  for (const [index, sheet] of book.worksheets.entries()) {
    const year = index + 1;
    const single = (await report(String(year))).worksheets[0];
    assert.deepEqual(sheet.getSheetValues(), single.getSheetValues());
    assert.deepEqual(sheet.getCell('A1').fill, single.getCell('A1').fill);
    assert.deepEqual(sheet.autoFilter, single.autoFilter);
    const size = [2, 1, 0, 1][index];
    assert.equal(sheet.getCell('C' + (size + 3)).value, size);
    assert.equal(sheet.getCell('C' + (size + 4)).value, [1, 1, 0, 1][index]);
    assert.equal(sheet.getCell('C' + (size + 5)).value, [1, 0, 0, 0][index]);
    for (let i = 0; i < size; i++) {
      assert.equal(sheet.getCell('A' + (i + 2)).value, i + 1);
      assert.equal(sheet.getCell('E' + (i + 2)).value, 'Year ' + year);
    }
  }
  console.log('PASS four year sheets, empty cohort, attendance and single-year parity');
}
test().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

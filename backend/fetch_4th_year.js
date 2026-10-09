const { PrismaClient } = require('@prisma/client');
const xlsx = require('xlsx');
const prisma = new PrismaClient();

async function main() {
  const students = await prisma.student.findMany({
    where: {
      year: 4,
    },
    select: {
      name: true,
      registerNumber: true,
      leetcodeUsername: true,
      leetcodeProfileUrl: true,
    }
  });

  // Map the students array to friendly column names
  const formattedData = students.map(s => ({
    "Name": s.name,
    "Rollnum": s.registerNumber,
    "Leetcode ID": s.leetcodeUsername,
    "Leetcode URL": s.leetcodeProfileUrl
  }));

  // Create a new workbook and a worksheet
  const workbook = xlsx.utils.book_new();
  const worksheet = xlsx.utils.json_to_sheet(formattedData);

  // Add the worksheet to the workbook
  xlsx.utils.book_append_sheet(workbook, worksheet, "4th Year Students");

  // Save the workbook as an actual .xlsx file
  const filePath = 'd:\\Desktop\\Leetcode tracter appilication\\4th_year_students.xlsx';
  xlsx.writeFile(workbook, filePath);
  
  console.log('Successfully created Excel file at ' + filePath);
}

main()
  .catch(e => {
    console.error("Error fetching students:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

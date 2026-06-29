const XLSX = require('xlsx');
const path = require('path');

const file = path.join(__dirname, 'elearning_mtu_courses.xlsx');
const workbook = XLSX.readFile(file);

const dosenSheet = workbook.Sheets['Daftar Dosen'];
if(dosenSheet) {
  const dosenData = XLSX.utils.sheet_to_json(dosenSheet);
  console.log('\nDaftar Dosen Columns:', Object.keys(dosenData[0]));
  console.log('Sample Dosen:', dosenData[0]);
}

const mkSheet = workbook.Sheets['Semua Mata Kuliah'];
const mkData = XLSX.utils.sheet_to_json(mkSheet);

const pagiCourses = mkData.filter(r => r['Nama Mata Kuliah'] && r['Nama Mata Kuliah'].toLowerCase().includes('(pagi)'));
console.log(`\nFound ${pagiCourses.length} Pagi courses.`);
console.log('Sample Pagi Courses:');
pagiCourses.slice(0, 5).forEach(c => console.log(`- ${c['Nama Mata Kuliah']} (${c['Dosen / Teacher']})`));

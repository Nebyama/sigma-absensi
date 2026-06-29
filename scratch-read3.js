const XLSX = require('xlsx');
const path = require('path');

const file = path.join(__dirname, 'elearning_mtu_courses.xlsx');
const workbook = XLSX.readFile(file);
const mkSheet = workbook.Sheets['Semua Mata Kuliah'];
const mkData = XLSX.utils.sheet_to_json(mkSheet);

const sample = mkData.map(r => r['Nama Mata Kuliah']).filter(Boolean).slice(0, 15);
console.log('Sample course names:\n', sample.join('\n'));

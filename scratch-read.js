const XLSX = require('xlsx');
const path = require('path');

const file = path.join(__dirname, 'elearning_mtu_courses.xlsx');
const workbook = XLSX.readFile(file);

console.log('Sheets:', workbook.SheetNames);
const mkSheetName = workbook.SheetNames.find(n => n.toLowerCase().includes('mata kuliah') || n.toLowerCase().includes('course'));
const mkSheet = workbook.Sheets[mkSheetName || workbook.SheetNames[0]];

const data = XLSX.utils.sheet_to_json(mkSheet);
console.log(`Total Rows in ${mkSheetName || workbook.SheetNames[0]}: ${data.length}`);

if (data.length > 0) {
  console.log('\nColumns:', Object.keys(data[0]));
  console.log('\nSample Row 1:', data[0]);
  
  // Try to find "Pagi"
  const pagiRows = data.filter(r => JSON.stringify(r).toLowerCase().includes('pagi'));
  console.log(`\nFound ${pagiRows.length} rows containing 'pagi'.`);
  if (pagiRows.length > 0) {
    console.log('Sample Pagi Row:', pagiRows[0]);
  }
}

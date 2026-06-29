const XLSX = require('xlsx');
const path = require('path');

const file = path.join(__dirname, 'elearning_mtu_courses.xlsx');
const workbook = XLSX.readFile(file);

console.log('\n📊 SHEET NAMES:', workbook.SheetNames);
console.log('\n' + '='.repeat(60));

workbook.SheetNames.forEach(sheetName => {
  console.log(`\n📄 SHEET: ${sheetName}`);
  console.log('─'.repeat(60));
  
  const sheet = workbook.Sheets[sheetName];
  const data = XLSX.utils.sheet_to_json(sheet);
  
  console.log(`Rows: ${data.length}`);
  if (data.length > 0) {
    console.log('Columns:', Object.keys(data[0]));
    console.log('\nData (first 5 rows):');
    data.slice(0, 5).forEach((row, i) => {
      console.log(`  [${i}]`, row);
    });
  }
});

console.log('\n' + '='.repeat(60) + '\n');

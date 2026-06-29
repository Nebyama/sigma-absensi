const XLSX = require('xlsx');
const path = require('path');

const file = path.join(__dirname, 'elearning_mtu_courses.xlsx');
const workbook = XLSX.readFile(file);

// Target dosen
const targetDosen = ['Hamjah', 'Hirzi', 'Preddy', 'Bosker', 'Purwanto'];

console.log('\n🔍 CARI DOSEN YANG DIMINTA:\n');

const dosenSheet = workbook.Sheets['Daftar Dosen'];
const dosenData = XLSX.utils.sheet_to_json(dosenSheet);

const foundDosen = [];
dosenData.forEach(row => {
  const nama = row['Nama Dosen / Teacher'] || '';
  targetDosen.forEach(target => {
    if (nama.toLowerCase().includes(target.toLowerCase())) {
      foundDosen.push({
        nama: nama,
        status: row['Status'],
        mkList: row['Daftar Mata Kuliah']
      });
      console.log(`✅ ${target} → ${nama}`);
    }
  });
});

console.log(`\n📌 Ditemukan: ${foundDosen.length} dari ${targetDosen.length} dosen\n`);

// Cari mata kuliah dari dosen tersebut
console.log('\n📚 MATA KULIAH YANG DITEMUKAN:\n');

const mkSheet = workbook.Sheets['Semua Mata Kuliah'];
const mkData = XLSX.utils.sheet_to_json(mkSheet);

const targetMK = [
  'basis data lanjutan',
  'jaringan komputer',
  'interaksi manusia',
  'algoritma dan pemrograman lanjutan',
  'kecerdasan buatan',
  'manajemen proyek',
  'keamanan sistem'
];

const foundMK = [];
mkData.forEach(row => {
  const mkName = row['Nama Mata Kuliah'] || '';
  const dosenName = row['Dosen / Teacher'] || '';
  
  targetMK.forEach(target => {
    if (mkName.toLowerCase().includes(target)) {
      // Cari dosen mana
      let dosenMatch = '';
      targetDosen.forEach(d => {
        if (dosenName.toLowerCase().includes(d.toLowerCase())) {
          dosenMatch = d;
        }
      });
      
      if (dosenMatch) {
        foundMK.push({
          nama: mkName,
          dosen: dosenMatch,
          courseId: row['Course ID'],
          dosenFull: dosenName
        });
        console.log(`✅ "${mkName}"`);
        console.log(`   └─ Dosen: ${dosenName}\n`);
      }
    }
  });
});

console.log(`\n📊 RINGKASAN:\n  Dosen: ${foundDosen.length}\n  Mata Kuliah: ${foundMK.length}\n`);

if (foundMK.length < targetMK.length) {
  console.log('⚠️  PERHATIAN: Beberapa MK tidak ditemukan di Excel');
  console.log('   Akan membuat data manual untuk MK yang diminta\n');
}

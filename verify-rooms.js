const Database = require('better-sqlite3');
const db = new Database('database.db');

const rooms = db.prepare('SELECT COUNT(*) as cnt FROM rooms').get();
console.log('✓ Total Ruangan:', rooms.cnt);
console.log('\n📋 Daftar Ruangan:');

const list = db.prepare('SELECT id, name, floor FROM rooms ORDER BY floor DESC, name').all();
list.forEach((r, i) => {
  console.log(`${i+1}. ${r.name} (${r.floor})`);
});

db.close();

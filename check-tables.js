const Database = require('better-sqlite3');
const db = new Database('database.db');

console.log('Tables in database:');
db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().forEach(t => {
  console.log('  -', t.name);
});

db.close();

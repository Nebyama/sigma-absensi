const Database = require('better-sqlite3');
const db = new Database('database.db');

console.log('Creating tables manually...');

try {
  db.exec(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL
  )`);
  console.log('✓ users table created');
} catch(e) {
  console.log('✗ users error:', e.message);
}

try {
  db.exec(`CREATE TABLE IF NOT EXISTS rooms (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    floor TEXT,
    capacity INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);
  console.log('✓ rooms table created');
} catch(e) {
  console.log('✗ rooms error:', e.message);
}

console.log('\nTables in database:');
db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().forEach(t => {
  console.log('  -', t.name);
});

db.close();

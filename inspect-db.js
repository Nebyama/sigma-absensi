const Database = require('better-sqlite3');
const db = new Database('sigma.db');

const users = db.prepare('SELECT role, COUNT(*) AS c FROM users GROUP BY role').all();
const courses = db.prepare('SELECT id, code, name FROM courses').all();
const students = db.prepare("SELECT name,email,nim,prodi FROM users WHERE role='mahasiswa'").all();
const dosen = db.prepare("SELECT name,email,nip,prodi FROM users WHERE role='dosen'").all();
console.log(JSON.stringify({users, courses, students, dosen}, null, 2));

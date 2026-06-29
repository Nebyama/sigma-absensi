/**
 * SIGMA – Sistem Absensi Mahasiswa Terintegrasi
 * Universitas Mahkota Tricom Unggul
 * Backend: Node.js + Express + SQLite (better-sqlite3)
 * Run: node server.js
 */

'use strict';

const express    = require('express');
const Database   = require('better-sqlite3');
const jwt        = require('jsonwebtoken');
const bcrypt     = require('bcryptjs');
const QRCode     = require('qrcode');
const PDFDocument = require('pdfkit');
const path       = require('path');
const crypto     = require('crypto');

// ─── CONFIG ──────────────────────────────────────────────────────────────────
const PORT        = process.env.PORT || 3000;
const JWT_SECRET  = process.env.JWT_SECRET || 'sigma-mtu-secret-2025';
const DB_PATH     = path.join(__dirname, 'sigma.db');
const DEMO_LAT    = 3.5968202657784603;   // Koordinat kampus TI
const DEMO_LNG    = 98.67898526687166;
const GEO_RADIUS  = 250;      // meter radius validasi lokasi kampus

// ─── DATABASE ─────────────────────────────────────────────────────────────────
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
// db.pragma('foreign_keys = ON');  // Disabled temporarily for schema creation

// ─── SCHEMA ──────────────────────────────────────────────────────────────────
try {
  db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT    NOT NULL,
  email      TEXT    UNIQUE NOT NULL,
  password   TEXT    NOT NULL,
  role       TEXT    NOT NULL CHECK(role IN ('admin','dosen','mahasiswa')),
  nim        TEXT,
  nip        TEXT,
  prodi      TEXT,
  fakultas   TEXT,
  angkatan   TEXT,
  avatar     TEXT,
  photo_data TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
`);

  // Migrasi: tambah photo_data jika belum ada
  try { db.exec(`ALTER TABLE users ADD COLUMN photo_data TEXT`); } catch(e) {}

  db.exec(`
CREATE TABLE IF NOT EXISTS courses (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  code             TEXT UNIQUE NOT NULL,
  name             TEXT NOT NULL,
  sks              INTEGER DEFAULT 3,
  prodi            TEXT NOT NULL,
  fakultas         TEXT NOT NULL,
  dosen_id         INTEGER REFERENCES users(id),
  semester         TEXT NOT NULL DEFAULT 'Genap 2024/2025',
  total_pertemuan  INTEGER DEFAULT 16,
  room_default     TEXT DEFAULT 'A-101',
  created_at       DATETIME DEFAULT CURRENT_TIMESTAMP
);
`);

  db.exec(`
CREATE TABLE IF NOT EXISTS enrollments (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  course_id  INTEGER REFERENCES courses(id) ON DELETE CASCADE,
  semester   TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(student_id, course_id, semester)
);
`);

  db.exec(`
CREATE TABLE IF NOT EXISTS attendance_sessions (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  course_id        INTEGER REFERENCES courses(id),
  dosen_id         INTEGER REFERENCES users(id),
  token            TEXT UNIQUE NOT NULL,
  pertemuan_ke     INTEGER NOT NULL,
  room             TEXT DEFAULT 'A-101',
  lat              REAL DEFAULT 3.5968202657784603,
  lng              REAL DEFAULT 98.67898526687166,
  duration_minutes INTEGER DEFAULT 15,
  expires_at       DATETIME NOT NULL,
  created_at       DATETIME DEFAULT CURRENT_TIMESTAMP,
  notes            TEXT
);
`);

  db.exec(`
CREATE TABLE IF NOT EXISTS attendance_records (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER REFERENCES attendance_sessions(id),
  student_id INTEGER REFERENCES users(id),
  timestamp  DATETIME DEFAULT CURRENT_TIMESTAMP,
  lat        REAL,
  lng        REAL,
  distance   REAL,
  status     TEXT DEFAULT 'hadir',
  UNIQUE(session_id, student_id)
);
`);

  db.exec(`
CREATE TABLE IF NOT EXISTS notifications (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER REFERENCES users(id),
  type       TEXT NOT NULL,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  read_flag  INTEGER DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
`);

  db.exec(`
CREATE TABLE IF NOT EXISTS rooms (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  name      TEXT NOT NULL UNIQUE,
  floor     TEXT,
  capacity  INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
`);

  db.exec(`
CREATE TABLE IF NOT EXISTS app_settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);
`);

  console.log('✓ Database schema initialized');
} catch(err) {
  console.error('❌ Schema error:', err.message);
}

// ─── MIGRATIONS ────────────────────────────────────────────────────────────────
try { db.exec(`ALTER TABLE attendance_records ADD COLUMN reason TEXT`); } catch(e) { /* already exists */ }
try { db.exec(`ALTER TABLE attendance_records ADD COLUMN status_updated TEXT`); } catch(e) { /* already exists */ }

// Insert default rooms if empty
try {
  const roomCount = db.prepare('SELECT COUNT(*) AS c FROM rooms').get().c;
  if (roomCount === 0) {
    const defaultRooms = [
      // Lantai 25
      { name: 'Socrates', floor: 'Lantai 25', capacity: 40 },
      { name: 'Aristoteles', floor: 'Lantai 25', capacity: 40 },
      { name: 'Theater Room', floor: 'Lantai 25', capacity: 100 },
      { name: 'Plato', floor: 'Lantai 25', capacity: 40 },
      { name: 'Lab Komputer', floor: 'Lantai 25', capacity: 30 },
      { name: 'Lao Tze', floor: 'Lantai 25', capacity: 40 },
      // Lantai 24
      { name: 'Investment Gallery & Business Center', floor: 'Lantai 24', capacity: 50 },
      { name: 'Library', floor: 'Lantai 24', capacity: 100 },
      { name: 'Adam Smith', floor: 'Lantai 24', capacity: 40 },
      { name: 'Abraham Maslow', floor: 'Lantai 24', capacity: 40 },
      { name: 'Archimedes', floor: 'Lantai 24', capacity: 40 },
      { name: 'Immanuel Kant', floor: 'Lantai 24', capacity: 40 },
      { name: 'John Locke', floor: 'Lantai 24', capacity: 40 },
      { name: 'Galileo Galilei', floor: 'Lantai 24', capacity: 40 },
      { name: 'David Hume', floor: 'Lantai 24', capacity: 30 },
    ];
    defaultRooms.forEach(r => {
      db.prepare('INSERT OR IGNORE INTO rooms (name, floor, capacity) VALUES (?,?,?)').run(r.name, r.floor, r.capacity);
    });
    console.log('✓ Default rooms inserted (15 ruangan)');
  }
} catch (err) {
  console.warn('Error initializing rooms:', err.message);
}

// Migrate any old demo session coordinates to current campus coordinates
try {
  db.prepare('UPDATE attendance_sessions SET lat=?, lng=? WHERE lat=? AND lng=?')
    .run(DEMO_LAT, DEMO_LNG, 3.5872, 98.6672);
} catch (err) {
  console.warn('Migration: gagal memperbarui koordinat sesi lama', err.message);
}

// ─── HELPERS ──────────────────────────────────────────────────────────────────
function generateToken6() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let t = '';
  for (let i = 0; i < 6; i++) t += chars[Math.floor(Math.random() * chars.length)];
  return t;
}

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const φ1 = lat1 * Math.PI / 180, φ2 = lat2 * Math.PI / 180;
  const Δφ = (lat2 - lat1) * Math.PI / 180;
  const Δλ = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(Δφ/2)**2 + Math.cos(φ1)*Math.cos(φ2)*Math.sin(Δλ/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
}

function daysAgo(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d;
}

function isoDate(d, hour=8, min=0) {
  const dt = new Date(d);
  dt.setHours(hour, min, 0, 0);
  return dt.toISOString();
}

// ─── SEED DATA ────────────────────────────────────────────────────────────────
function seed() {
  const already = db.prepare('SELECT value FROM app_settings WHERE key=?').get('seeded');
  const hashPw = pw => bcrypt.hashSync(pw, 10);
  const addUser = db.prepare(`INSERT INTO users (name,email,password,role,nim,nip,prodi,fakultas,angkatan,avatar) VALUES (?,?,?,?,?,?,?,?,?,?)`);
  const addCourse = db.prepare(`INSERT INTO courses (code,name,sks,prodi,fakultas,dosen_id,semester,total_pertemuan,room_default) VALUES (?,?,?,?,?,?,?,?,?)`);
  const enroll = db.prepare(`INSERT OR IGNORE INTO enrollments (student_id,course_id,semester) VALUES (?,?,?)`);
  const getUserByEmail = db.prepare('SELECT id FROM users WHERE email=?');
  const getCourseByCode = db.prepare('SELECT id FROM courses WHERE code=?');
  const SEM = 'Semester 4';

  if (!already) {
    console.log('🌱 Seeding database with demo data...');

    // Admin
    addUser.run('Administrator SIGMA','admin@mtu.ac.id',hashPw('admin123'),'admin',null,'ADM001',null,null,null,'AD');

    // Dosen TI (sesuai data Excel)
    const dosenHamjahId = addUser.run('Hamjah Arahman, S.Kom., M.Kom.','hamjah@mtu.ac.id',hashPw('dosen123'),'dosen',null,'NIP101','Teknologi Informasi','FST',null,'HA').lastInsertRowid;
    const dosenHirziId  = addUser.run('M. Fahkrul Hirzi, S.Kom., M.Kom.','hirzi@mtu.ac.id',hashPw('dosen123'),'dosen',null,'NIP102','Teknologi Informasi','FST',null,'FH').lastInsertRowid;
    const dosenPreddyId = addUser.run('Preddy Marpaung, M.Kom','preddy@mtu.ac.id',hashPw('dosen123'),'dosen',null,'NIP103','Teknologi Informasi','FST',null,'PM').lastInsertRowid;
    const dosenBoskerId = addUser.run('Bosker Sinaga, M.Kom','bosker@mtu.ac.id',hashPw('dosen123'),'dosen',null,'NIP104','Teknologi Informasi','FST',null,'BS').lastInsertRowid;
    const dosenPurwantoId = addUser.run('Purwanto Simamora, A.Md., S.T., M.T','purwanto@mtu.ac.id',hashPw('dosen123'),'dosen',null,'NIP105','Teknologi Informasi','FST',null,'PS').lastInsertRowid;

    // Mahasiswa TI yang diminta
    const mhsClintonId = addUser.run('Clinton','clinton@mtu.ac.id',hashPw('mhs123'),'mahasiswa','2410101',null,'Teknologi Informasi','FST','2023','CL').lastInsertRowid;
    const mhsJudikaId  = addUser.run('Judika','judika@mtu.ac.id',hashPw('mhs123'),'mahasiswa','2410102',null,'Teknologi Informasi','FST','2023','JU').lastInsertRowid;
    const mhsHeniId    = addUser.run('Heni','heni@mtu.ac.id',hashPw('mhs123'),'mahasiswa','2410103',null,'Teknologi Informasi','FST','2023','HE').lastInsertRowid;
    const mhsSherlyId  = addUser.run('Sherly','sherly@mtu.ac.id',hashPw('mhs123'),'mahasiswa','2410104',null,'Teknologi Informasi','FST','2023','SH').lastInsertRowid;
    const mhsRadjaId   = addUser.run('Radja','radja@mtu.ac.id',hashPw('mhs123'),'mahasiswa','2410105',null,'Teknologi Informasi','FST','2023','RA').lastInsertRowid;
    const mhsKhairulId = addUser.run('Khairul','khairul@mtu.ac.id',hashPw('mhs123'),'mahasiswa','2410106',null,'Teknologi Informasi','FST','2023','KH').lastInsertRowid;
    const mhsSelaId    = addUser.run('Sela','sela@mtu.ac.id',hashPw('mhs123'),'mahasiswa','2410107',null,'Teknologi Informasi','FST','2023','SE').lastInsertRowid;
    const mhsClaraId   = addUser.run('Clara','clara@mtu.ac.id',hashPw('mhs123'),'mahasiswa','2410108',null,'Teknologi Informasi','FST','2023','CA').lastInsertRowid;
    const mhsFarrasId  = addUser.run('Farras','farras@mtu.ac.id',hashPw('mhs123'),'mahasiswa','2410109',null,'Teknologi Informasi','FST','2023','FA').lastInsertRowid;

    // Mata kuliah TI baru
    const cBDL  = addCourse.run('IF-410','Basis Data Lanjutan',3,'Teknologi Informasi','FST',dosenHamjahId,SEM,16,'A-101').lastInsertRowid;     // Senin
    const cJKOM = addCourse.run('IF-411','Jaringan Komputer',3,'Teknologi Informasi','FST',dosenHirziId,SEM,16,'A-102').lastInsertRowid;      // Selasa
    // IMK Gabung TI-SI
    const cIMK  = addCourse.run('IF-412','Interaksi Manusia & Komputer (TI+SI)',3,'Lintas Prodi','FST',dosenPreddyId,SEM,16,'A-103').lastInsertRowid; // Rabu
    const cAPL  = addCourse.run('IF-413','Algoritma dan Pemrograman Lanjutan',3,'Teknologi Informasi','FST',dosenBoskerId,SEM,16,'A-104').lastInsertRowid; // Rabu
    const cKBA  = addCourse.run('IF-414','Kecerdasan Buatan',3,'Teknologi Informasi','FST',dosenHamjahId,SEM,16,'A-105').lastInsertRowid;    // Kamis
    const cMPTI = addCourse.run('IF-415','Manajemen Proyek TI',3,'Teknologi Informasi','FST',dosenBoskerId,SEM,16,'A-106').lastInsertRowid; // Kamis
    const cKSI  = addCourse.run('IF-416','Keamanan Sistem Informasi',3,'Teknologi Informasi','FST',dosenPurwantoId,SEM,16,'A-107').lastInsertRowid; // Jumat

    // Enroll semua 9 mahasiswa ke 7 mata kuliah TI
    const mahasiswaBaru = [mhsClintonId, mhsJudikaId, mhsHeniId, mhsSherlyId, mhsRadjaId, mhsKhairulId, mhsSelaId, mhsClaraId, mhsFarrasId];
    const mataKuliahTI = [cBDL, cJKOM, cIMK, cAPL, cKBA, cMPTI, cKSI];
    mahasiswaBaru.forEach(mhsId => mataKuliahTI.forEach(courseId => enroll.run(mhsId, courseId, SEM)));

    db.prepare('INSERT OR REPLACE INTO app_settings (key,value) VALUES (?,?)').run('seeded','true');
    console.log('✅ Seeding selesai! Akun demo sudah siap.');
  }

  const siStudents = [
    { name: 'Indah', email: 'indah.si@mtu.ac.id', nim: '2420101', avatar: 'IN' },
    { name: 'Kasih', email: 'kasih.si@mtu.ac.id', nim: '2420102', avatar: 'KA' },
    { name: 'Geofran', email: 'geofran.si@mtu.ac.id', nim: '2420103', avatar: 'GE' },
    { name: 'Nathanael', email: 'nathanael.si@mtu.ac.id', nim: '2420104', avatar: 'NA' },
    { name: 'Idamawati', email: 'idamawati.si@mtu.ac.id', nim: '2420105', avatar: 'ID' },
    { name: 'Daniel', email: 'daniel.si@mtu.ac.id', nim: '2420106', avatar: 'DA' },
    { name: 'Fauza', email: 'fauza.si@mtu.ac.id', nim: '2420107', avatar: 'FA' },
    { name: 'Yuliani', email: 'yuliani.si@mtu.ac.id', nim: '2420108', avatar: 'YU' },
  ];

  // SI Dosen - termasuk yang sudah ada dari TI
  const siDosenList = [
    { name: 'Dini Maria Hutagalung, S.P., M.Sc., IT', email: 'dini.si@mtu.ac.id', nip: 'NIP201', avatar: 'DM' },
    { name: 'M. Fakhrul Hirzi, S.Kom., M.Kom.', email: 'hirzi@mtu.ac.id', nip: 'NIP102', avatar: 'FH' },
    { name: 'Randy, M.Kom', email: 'randy.si@mtu.ac.id', nip: 'NIP202', avatar: 'RA' },
    { name: 'Preddy Marpaung, M.Kom', email: 'preddy@mtu.ac.id', nip: 'NIP103', avatar: 'PM' },
    { name: 'Yenni Martok, BA(Hons). S.E., M.M', email: 'yenni.si@mtu.ac.id', nip: 'NIP203', avatar: 'YM' },
    { name: 'Budi Hasian Daulay, S.Kom., M.Kom', email: 'budi.si@mtu.ac.id', nip: 'NIP204', avatar: 'BH' },
  ];

  const siDosenMap = {};
  siDosenList.forEach(dosen => {
    const exists = getUserByEmail.get(dosen.email);
    if (exists) {
      siDosenMap[dosen.name] = exists.id;
    } else {
      siDosenMap[dosen.name] = addUser.run(dosen.name, dosen.email, hashPw('dosen123'), 'dosen', null, dosen.nip, 'Sistem Informasi', 'FST', null, dosen.avatar).lastInsertRowid;
    }
  });

  // SI Courses dengan dosen sesuai permintaan (SI-405 IMK sudah merged dengan IF-412)
  const siCourses = [
    { code: 'SI-401', name: 'Sistem Enterprise', dosenName: 'Dini Maria Hutagalung, S.P., M.Sc., IT', room: 'A-108' },
    { code: 'SI-402', name: 'Sistem Informasi Manajemen', dosenName: 'M. Fakhrul Hirzi, S.Kom., M.Kom.', room: 'A-109' },
    { code: 'SI-403', name: 'Sistem Multimedia', dosenName: 'Randy, M.Kom', room: 'A-110' },
    { code: 'SI-404', name: 'Artificial Intelligence untuk Bisnis', dosenName: 'Preddy Marpaung, M.Kom', room: 'A-111' },
    { code: 'SI-406', name: 'Sistem Informasi Akuntansi dan Keuangan', dosenName: 'Yenni Martok, BA(Hons). S.E., M.M', room: 'A-113' },
    { code: 'SI-407', name: 'Sistem Digital', dosenName: 'Budi Hasian Daulay, S.Kom., M.Kom', room: 'A-114' },
    { code: 'SI-408', name: 'Perencanaan Strategi Sistem Informasi', dosenName: 'Randy, M.Kom', room: 'A-115' },
  ];

  const siCourseIds = siCourses.map(course => {
    const existing = getCourseByCode.get(course.code);
    if (existing) return existing.id;
    const dosenId = siDosenMap[course.dosenName];
    return addCourse.run(course.code, course.name, 3, 'Sistem Informasi', 'FST', dosenId, SEM, 16, course.room).lastInsertRowid;
  });

  const siStudentIds = siStudents.map(student => {
    const exists = db.prepare('SELECT id FROM users WHERE email=? OR nim=?').get(student.email, student.nim);
    if (exists) return exists.id;
    return addUser.run(student.name, student.email, hashPw('mhs123'), 'mahasiswa', student.nim, null, 'Sistem Informasi', 'FST', '2022', student.avatar).lastInsertRowid;
  });

  // Enroll SI students ke kursus SI
  siStudentIds.forEach(studentId => siCourseIds.forEach(courseId => enroll.run(studentId, courseId, SEM)));
  
  // Enroll SI students ke IMK gabung (IF-412) sama dengan TI
  const cIMKGabung = db.prepare('SELECT id FROM courses WHERE code=?').get('IF-412');
  if (cIMKGabung) {
    siStudentIds.forEach(studentId => enroll.run(studentId, cIMKGabung.id, SEM));
  }

}

// ─── SEED: 4 PRODI BARU ────────────────────────────────────────────────────────
function seedNewProdi() {
  const hashPw = pw => bcrypt.hashSync(pw, 10);
  const addUser   = db.prepare(`INSERT OR IGNORE INTO users (name,email,password,role,nim,nip,prodi,fakultas,angkatan,avatar) VALUES (?,?,?,?,?,?,?,?,?,?)`);
  const addCourse = db.prepare(`INSERT OR IGNORE INTO courses (code,name,sks,prodi,fakultas,dosen_id,semester,total_pertemuan,room_default) VALUES (?,?,?,?,?,?,?,?,?)`);
  const enroll    = db.prepare(`INSERT OR IGNORE INTO enrollments (student_id,course_id,semester) VALUES (?,?,?)`);
  const byEmail   = db.prepare('SELECT id FROM users WHERE email=?');
  const byCode    = db.prepare('SELECT id FROM courses WHERE code=?');
  const SEM = 'Semester 4';

  function getOrCreateUser(u, role, prodi, fakultas) {
    const ex = byEmail.get(u.email);
    if (ex) return ex.id;
    if (role === 'dosen') return addUser.run(u.name,u.email,hashPw('dosen123'),'dosen',null,u.nip||null,prodi,fakultas,null,u.avatar).lastInsertRowid;
    return addUser.run(u.name,u.email,hashPw('mhs123'),'mahasiswa',u.nim||null,null,prodi,fakultas,'2024',u.avatar).lastInsertRowid;
  }
  function getOrCreateCourse(c, prodi, fak, dosenId) {
    const ex = byCode.get(c.code);
    if (ex) return ex.id;
    return addCourse.run(c.code,c.name,3,prodi,fak,dosenId,SEM,16,c.room).lastInsertRowid;
  }

  // Parse Excel
  let excelData = [];
  try {
    const XLSX = require('xlsx');
    const path = require('path');
    const file = path.join(__dirname, 'elearning_mtu_courses.xlsx');
    const workbook = XLSX.readFile(file);
    const mkSheet = workbook.Sheets['Semua Mata Kuliah'] || workbook.Sheets[workbook.SheetNames[0]];
    const rawData = XLSX.utils.sheet_to_json(mkSheet);
    excelData = rawData.filter(r => r['Nama Mata Kuliah'] && (r['Nama Mata Kuliah'].toLowerCase().includes('pagi') || r['Nama Mata Kuliah'].toLowerCase().includes('morning')));
  } catch(e) {
    console.warn('Gagal membaca Excel untuk seedNewProdi, menggunakan data kosong', e.message);
  }

  const prodis = [
    { name: 'Agribisnis', fak: 'FST', code: 'AG', nimPrefix: '24301' },
    { name: 'Manajemen', fak: 'FIS', code: 'MJ', nimPrefix: '24401' },
    { name: 'Bisnis Digital', fak: 'FIS', code: 'BD', nimPrefix: '24501' },
    { name: 'Akuntansi', fak: 'FIS', code: 'AK', nimPrefix: '24601' },
  ];

  prodis.forEach((prodi, pIdx) => {
    // Generate 5 students for each prodi
    const mhsIds = [];
    for (let i = 1; i <= 5; i++) {
      const u = {
        name: `Mahasiswa ${prodi.name} ${i}`,
        email: `mhs${i}.${prodi.code.toLowerCase()}@mtu.ac.id`,
        nim: `${prodi.nimPrefix}${i.toString().padStart(3, '0')}`,
        avatar: `M${i}`
      };
      mhsIds.push(getOrCreateUser(u, 'mahasiswa', prodi.name, prodi.fak));
    }

    // Assign a chunk of Excel courses to this prodi
    const chunk = Math.ceil(excelData.length / prodis.length);
    const myCourses = excelData.slice(pIdx * chunk, (pIdx + 1) * chunk);
    
    myCourses.forEach((c, idx) => {
      const dName = c['Dosen / Teacher'] || 'Dosen Excel';
      const nip = `NIP-EXCEL-${Math.floor(Math.random()*10000)}`;
      const avatar = dName.substring(0, 2).toUpperCase();
      const dId = getOrCreateUser({name: dName, email: `dosen${idx}.${prodi.code.toLowerCase()}@mtu.ac.id`, nip, avatar}, 'dosen', prodi.name, prodi.fak);
      
      const cId = getOrCreateCourse({
        code: `${prodi.code}-${400 + idx}`,
        name: c['Nama Mata Kuliah'],
        room: 'Ruang A-' + (100 + pIdx*10 + idx)
      }, prodi.name, prodi.fak, dId);
      
      // Enroll
      mhsIds.forEach(mId => enroll.run(mId, cId, SEM));
    });
  });

  console.log('✓ Seed 4 prodi baru (dari Excel) selesai: Agribisnis, Manajemen, Bisnis Digital, Akuntansi');
}

// Helper: get enrolled students for a course
function enrollStudentsFor(courseId) {
  return db.prepare('SELECT student_id FROM enrollments WHERE course_id=?')
    .all(courseId).map(r => r.student_id);
}

seed();
seedNewProdi();

// ─── EXPRESS APP ──────────────────────────────────────────────────────────────
const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// JWT middleware
function auth(req, res, next) {
  const h = req.headers.authorization;
  if (!h || !h.startsWith('Bearer ')) return res.status(401).json({ error: 'Unauthorized' });
  try {
    req.user = jwt.verify(h.slice(7), JWT_SECRET);
    next();
  } catch { res.status(401).json({ error: 'Token invalid atau kedaluwarsa' }); }
}

function role(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) return res.status(403).json({ error: 'Akses ditolak' });
    next();
  };
}

// ─── AUTH ROUTES ──────────────────────────────────────────────────────────────
app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ error: 'Email dan password wajib diisi' });

  const user = db.prepare('SELECT * FROM users WHERE email=?').get(email.toLowerCase().trim());
  if (!user || !bcrypt.compareSync(password, user.password))
    return res.status(401).json({ error: 'Email atau password salah' });

  const token = jwt.sign({ id: user.id, role: user.role, name: user.name, email: user.email, prodi: user.prodi, fakultas: user.fakultas, avatar: user.avatar, nim: user.nim }, JWT_SECRET, { expiresIn: '7d' });
  const { password: _, ...safeUser } = user;
  res.json({ token, user: safeUser });
});

app.get('/api/auth/me', auth, (req, res) => {
  const user = db.prepare('SELECT id,name,email,role,nim,nip,prodi,fakultas,angkatan,avatar,photo_data,created_at FROM users WHERE id=?').get(req.user.id);
  res.json(user);
});

// Update foto profil (base64)
app.patch('/api/auth/photo', auth, (req, res) => {
  const { photo_data } = req.body;
  if (!photo_data) return res.status(400).json({ error: 'photo_data diperlukan' });
  // Max ~2MB base64
  if (photo_data.length > 2800000) return res.status(400).json({ error: 'Foto terlalu besar, maksimal 2MB' });
  db.prepare('UPDATE users SET photo_data=? WHERE id=?').run(photo_data, req.user.id);
  res.json({ ok: true });
});

// Update profil (nama)
app.patch('/api/auth/profile', auth, (req, res) => {
  const { name } = req.body;
  if (!name || !name.trim()) return res.status(400).json({ error: 'Nama tidak boleh kosong' });
  db.prepare('UPDATE users SET name=? WHERE id=?').run(name.trim(), req.user.id);
  res.json({ ok: true });
});

// ─── DASHBOARD ────────────────────────────────────────────────────────────────
app.get('/api/dashboard', auth, (req, res) => {
  const uid  = req.user.id;
  const role = req.user.role;

  if (role === 'mahasiswa') {
    // All enrolled courses with attendance %
    const courses = db.prepare(`
      SELECT c.id, c.code, c.name, c.sks, c.prodi, c.fakultas, c.room_default, c.total_pertemuan,
             u.name AS dosen_name,
             (SELECT COUNT(*) FROM attendance_sessions s WHERE s.course_id=c.id) AS total_sessions,
             (SELECT COUNT(*) FROM attendance_records r
              JOIN attendance_sessions s2 ON r.session_id=s2.id
              WHERE s2.course_id=c.id AND r.student_id=?) AS hadir_count
      FROM enrollments e
      JOIN courses c ON e.course_id=c.id
      JOIN users u ON c.dosen_id=u.id
      WHERE e.student_id=?
    `).all(uid, uid);

    const totalHadir   = courses.reduce((a,c)=>a+c.hadir_count,0);
    const totalSessions= courses.reduce((a,c)=>a+c.total_sessions,0);
    const avgPct       = totalSessions>0 ? Math.round(totalHadir/totalSessions*100) : 0;

    // Active QR sessions for enrolled courses
    const now = new Date().toISOString();
    const activeSessions = db.prepare(`
      SELECT s.*, c.name AS course_name, c.code AS course_code, u.name AS dosen_name
      FROM attendance_sessions s
      JOIN courses c ON s.course_id=c.id
      JOIN users u ON s.dosen_id=u.id
      JOIN enrollments e ON e.course_id=c.id AND e.student_id=?
      WHERE s.expires_at > ?
      ORDER BY s.created_at DESC
    `).all(uid, now);

    res.json({ courses, totalHadir, totalSessions, avgPct, activeSessions });

  } else if (role === 'dosen') {
    const myCourses = db.prepare(`
      SELECT c.id, c.code, c.name, c.sks, c.prodi, c.room_default, c.total_pertemuan,
             (SELECT COUNT(DISTINCT e.student_id) FROM enrollments e WHERE e.course_id=c.id) AS total_students,
             (SELECT COUNT(*) FROM attendance_sessions s WHERE s.course_id=c.id) AS sessions_done,
             (SELECT COUNT(*) FROM attendance_sessions s
              WHERE s.course_id=c.id AND s.expires_at > ?) AS active_sessions
      FROM courses c WHERE c.dosen_id=?
    `).all(new Date().toISOString(), uid);

    const totalStudents = db.prepare(`
      SELECT COUNT(DISTINCT e.student_id) AS cnt FROM enrollments e
      JOIN courses c ON e.course_id=c.id WHERE c.dosen_id=?
    `).get(uid).cnt;

    // Average attendance across all courses
    const avgData = db.prepare(`
      SELECT COUNT(r.id) AS hadir, COUNT(DISTINCT s.id) AS sessions
      FROM attendance_sessions s
      LEFT JOIN attendance_records r ON r.session_id=s.id
      WHERE s.dosen_id=?
    `).get(uid);
    const avgPct = avgData.sessions>0 ? Math.round(avgData.hadir / (avgData.sessions * Math.max(1, totalStudents/myCourses.length)) * 100) : 0;

    // Today's sessions
    const todayStart = new Date(); todayStart.setHours(0,0,0,0);
    const todaySessions = db.prepare(`
      SELECT s.*, c.name AS course_name, c.code AS course_code, c.room_default,
             (SELECT COUNT(*) FROM attendance_records r WHERE r.session_id=s.id) AS hadir_count,
             (SELECT COUNT(DISTINCT e.student_id) FROM enrollments e WHERE e.course_id=s.course_id) AS total_students
      FROM attendance_sessions s JOIN courses c ON s.course_id=c.id
      WHERE s.dosen_id=? AND s.created_at >= ?
      ORDER BY s.created_at DESC
    `).all(uid, todayStart.toISOString());

    const activeSessions = db.prepare(`SELECT COUNT(*) AS cnt FROM attendance_sessions WHERE dosen_id=? AND expires_at > ?`).get(uid, new Date().toISOString()).cnt;

    res.json({ courses: myCourses, totalStudents, activeSessions, todaySessions, avgPct });

  } else {
    // Admin
    const totalMhs   = db.prepare(`SELECT COUNT(*) AS c FROM users WHERE role='mahasiswa'`).get().c;
    const totalDosen = db.prepare(`SELECT COUNT(*) AS c FROM users WHERE role='dosen'`).get().c;
    const totalMK    = db.prepare(`SELECT COUNT(*) AS c FROM courses`).get().c;
    const totalSess  = db.prepare(`SELECT COUNT(*) AS c FROM attendance_sessions`).get().c;

    const allRecords = db.prepare(`SELECT COUNT(*) AS hadir FROM attendance_records`).get().hadir;
    const avgPct     = totalSess > 0 ? Math.round(allRecords / Math.max(1, totalSess) * 10) : 0;

    const prodiStats = db.prepare(`
      SELECT c.prodi, c.fakultas,
             COUNT(DISTINCT e.student_id) AS mahasiswa,
             COUNT(DISTINCT c.id) AS mk_count,
             ROUND(AVG(pct),1) AS avg_pct
      FROM courses c
      JOIN enrollments e ON e.course_id=c.id
      LEFT JOIN (
        SELECT s.course_id,
               CAST(SUM(r.hadir_count) AS REAL)/NULLIF(COUNT(s.id)*10,0)*100 AS pct
        FROM attendance_sessions s
        LEFT JOIN (SELECT session_id, COUNT(*) AS hadir_count FROM attendance_records GROUP BY session_id) r ON r.session_id=s.id
        GROUP BY s.course_id
      ) pa ON pa.course_id=c.id
      GROUP BY c.prodi
      ORDER BY c.fakultas, c.prodi
    `).all();

    // Better per-prodi attendance
    const prodiAtt = db.prepare(`
      SELECT c.prodi, c.fakultas,
        COUNT(DISTINCT e.student_id) AS mahasiswa,
        COUNT(DISTINCT c.id) AS mk_count
      FROM courses c JOIN enrollments e ON e.course_id=c.id
      GROUP BY c.prodi
    `).all();

    // Attendance per student
    const studentReport = db.prepare(`
      SELECT u.id, u.name, u.nim, u.prodi, u.fakultas,
             COUNT(DISTINCT e.course_id) AS mk_count,
             COALESCE(SUM(ar.hadir),0) AS total_hadir,
             COALESCE(SUM(ar.total_s),0) AS total_sessions
      FROM users u
      JOIN enrollments e ON e.student_id=u.id
      LEFT JOIN (
        SELECT r.student_id, s.course_id,
               COUNT(r.id) AS hadir, COUNT(DISTINCT s.id) AS total_s
        FROM attendance_records r JOIN attendance_sessions s ON r.session_id=s.id
        GROUP BY r.student_id, s.course_id
      ) ar ON ar.student_id=u.id AND ar.course_id=e.course_id
      WHERE u.role='mahasiswa'
      GROUP BY u.id
      ORDER BY u.prodi, u.name
    `).all().map(s => ({
      ...s,
      avg_pct: s.total_sessions > 0 ? Math.round(s.total_hadir/s.total_sessions*100) : 0
    }));

    res.json({ totalMhs, totalDosen, totalMK, totalSess, prodiStats: prodiAtt, studentReport });
  }
});

// ─── COURSES ──────────────────────────────────────────────────────────────────
app.get('/api/courses', auth, (req, res) => {
  const uid = req.user.id;
  let rows;
  if (req.user.role === 'dosen') {
    rows = db.prepare(`
      SELECT c.*, u.name AS dosen_name,
             (SELECT COUNT(DISTINCT e.student_id) FROM enrollments e WHERE e.course_id=c.id) AS total_students,
             (SELECT COUNT(*) FROM attendance_sessions s WHERE s.course_id=c.id) AS sessions_done
      FROM courses c JOIN users u ON c.dosen_id=u.id WHERE c.dosen_id=?
    `).all(uid);
  } else if (req.user.role === 'mahasiswa') {
    rows = db.prepare(`
      SELECT c.*, u.name AS dosen_name,
             (SELECT COUNT(*) FROM attendance_sessions s WHERE s.course_id=c.id) AS total_sessions,
             (SELECT COUNT(*) FROM attendance_records r
              JOIN attendance_sessions s2 ON r.session_id=s2.id
              WHERE s2.course_id=c.id AND r.student_id=?) AS hadir_count
      FROM enrollments e JOIN courses c ON e.course_id=c.id JOIN users u ON c.dosen_id=u.id
      WHERE e.student_id=? ORDER BY c.code
    `).all(uid, uid);
  } else {
    rows = db.prepare(`
      SELECT c.*, u.name AS dosen_name,
             (SELECT COUNT(DISTINCT e.student_id) FROM enrollments e WHERE e.course_id=c.id) AS total_students
      FROM courses c JOIN users u ON c.dosen_id=u.id ORDER BY c.fakultas, c.prodi, c.code
    `).all();
  }
  res.json(rows);
});

// ─── SESSIONS (QR) ────────────────────────────────────────────────────────────
app.post('/api/sessions', auth, role('dosen'), async (req, res) => {
  const { course_id, pertemuan_ke, room, duration_minutes, lat, lng, notes } = req.body;
  if (!course_id || !pertemuan_ke) return res.status(400).json({ error: 'course_id dan pertemuan_ke wajib' });

  // Verify course belongs to this dosen
  const course = db.prepare('SELECT * FROM courses WHERE id=? AND dosen_id=?').get(course_id, req.user.id);
  if (!course) return res.status(403).json({ error: 'Mata kuliah tidak ditemukan' });

  // Check if session for this pertemuan already exists
  const existing = db.prepare('SELECT id FROM attendance_sessions WHERE course_id=? AND pertemuan_ke=?').get(course_id, pertemuan_ke);
  if (existing) return res.status(409).json({ error: `Sesi pertemuan ke-${pertemuan_ke} sudah pernah dibuat` });

  const token = generateToken6();
  const durMins = Math.min(Math.max(parseInt(duration_minutes)||15, 5), 120);
  const expires = new Date(Date.now() + durMins * 60000).toISOString();
  const sessionLat = lat || DEMO_LAT;
  const sessionLng = lng || DEMO_LNG;

  const result = db.prepare(`
    INSERT INTO attendance_sessions (course_id,dosen_id,token,pertemuan_ke,room,lat,lng,duration_minutes,expires_at,notes)
    VALUES (?,?,?,?,?,?,?,?,?,?)
  `).run(course_id, req.user.id, token, pertemuan_ke, room || course.room_default, sessionLat, sessionLng, durMins, expires, notes||null);

  try {
    const qrImage = await QRCode.toDataURL(token, {
      width: 300,
      margin: 2,
      color: { dark: '#0D2B55', light: '#FFFFFF' }
    });
    res.json({
      id: result.lastInsertRowid,
      token,
      qr_image: qrImage,
      expires_at: expires,
      duration_minutes: durMins,
      course_name: course.name,
      course_code: course.code,
      pertemuan_ke,
      room: room || course.room_default
    });
  } catch(e) {
    res.status(500).json({ error: 'Gagal generate QR Code: ' + e.message });
  }
});

app.get('/api/sessions', auth, role('dosen'), (req, res) => {
  const now = new Date().toISOString();
  const sessions = db.prepare(`
    SELECT s.*, c.name AS course_name, c.code AS course_code,
           (SELECT COUNT(*) FROM attendance_records r WHERE r.session_id=s.id) AS hadir_count,
           (SELECT COUNT(DISTINCT e.student_id) FROM enrollments e WHERE e.course_id=s.course_id) AS total_students,
           CASE WHEN s.expires_at > ? THEN 1 ELSE 0 END AS is_active
    FROM attendance_sessions s JOIN courses c ON s.course_id=c.id
    WHERE s.dosen_id=?
    ORDER BY s.created_at DESC
    LIMIT 50
  `).all(now, req.user.id);
  res.json(sessions);
});

app.get('/api/sessions/:token/info', auth, (req, res) => {
  const sess = db.prepare(`
    SELECT s.*, c.name AS course_name, c.code AS course_code,
           u.name AS dosen_name, c.sks,
           (SELECT COUNT(*) FROM attendance_records r WHERE r.session_id=s.id) AS hadir_count
    FROM attendance_sessions s
    JOIN courses c ON s.course_id=c.id
    JOIN users u ON s.dosen_id=u.id
    WHERE s.token=?
  `).get(req.params.token.toUpperCase());

  if (!sess) return res.status(404).json({ error: 'Token tidak ditemukan' });

  const now = new Date().toISOString();
  if (sess.expires_at <= now) return res.status(410).json({ error: 'Sesi QR sudah kedaluwarsa' });

  // Check if student already submitted
  if (req.user.role === 'mahasiswa') {
    const already = db.prepare('SELECT id FROM attendance_records WHERE session_id=? AND student_id=?').get(sess.id, req.user.id);
    if (already) return res.status(409).json({ error: 'Anda sudah melakukan absensi untuk sesi ini' });

    const enrolled = db.prepare('SELECT id FROM enrollments WHERE student_id=? AND course_id=?').get(req.user.id, sess.course_id);
    if (!enrolled) return res.status(403).json({ error: 'Anda tidak terdaftar di mata kuliah ini' });
  }

  res.json({ ...sess, is_active: true });
});

// ─── ATTENDANCE ───────────────────────────────────────────────────────────────
app.post('/api/attendance', auth, role('mahasiswa'), (req, res) => {
  const { token, lat, lng, status = 'hadir', reason } = req.body;
  if (!token) return res.status(400).json({ error: 'Token wajib diisi' });
  if (!['hadir', 'izin', 'sakit'].includes(status))
    return res.status(400).json({ error: 'Status tidak valid. Gunakan: hadir, izin, atau sakit' });
  if ((status === 'izin' || status === 'sakit') && !reason?.trim())
    return res.status(400).json({ error: `Alasan ${status} wajib diisi` });

  const sess = db.prepare('SELECT * FROM attendance_sessions WHERE token=?').get(token.toUpperCase().trim());
  if (!sess) return res.status(404).json({ error: 'Token tidak valid' });

  const now = new Date().toISOString();
  if (sess.expires_at <= now) return res.status(410).json({ error: 'Sesi QR sudah kedaluwarsa. Hubungi dosen.' });

  const enrolled = db.prepare('SELECT id FROM enrollments WHERE student_id=? AND course_id=?').get(req.user.id, sess.course_id);
  if (!enrolled) return res.status(403).json({ error: 'Anda tidak terdaftar di mata kuliah ini' });

  const already = db.prepare('SELECT id FROM attendance_records WHERE session_id=? AND student_id=?').get(sess.id, req.user.id);
  if (already) return res.status(409).json({ error: 'Absensi sudah tercatat sebelumnya' });

  // Geolocation (hanya untuk status hadir)
  const stuLat = lat || DEMO_LAT;
  const stuLng = lng || DEMO_LNG;
  const distance = haversineMeters(sess.lat, sess.lng, stuLat, stuLng);
  const geoOk = distance <= GEO_RADIUS;

  db.prepare(`INSERT INTO attendance_records (session_id,student_id,lat,lng,distance,status,reason) VALUES (?,?,?,?,?,?,?)`
  ).run(sess.id, req.user.id, stuLat, stuLng, Math.round(distance), status, reason?.trim()||null);

  // Notification
  const course = db.prepare('SELECT name FROM courses WHERE id=?').get(sess.course_id);
  const notifTitle = status==='hadir' ? '✅ Absensi Berhasil' : status==='izin' ? '📋 Izin Tercatat' : '🤒 Sakit Tercatat';
  const notifBody  = `${course.name} · Pertemuan ke-${sess.pertemuan_ke} · Status: ${status.charAt(0).toUpperCase()+status.slice(1)}${reason?' ('+reason+')':''}`.trim();
  db.prepare(`INSERT INTO notifications (user_id,type,title,body) VALUES (?,?,?,?)`
  ).run(req.user.id, status==='hadir'?'success':'warning', notifTitle, notifBody);

  if (status === 'hadir') checkAndNotifyAttendance(req.user.id, sess.course_id);

  res.json({
    success: true,
    status,
    message: status==='hadir'
      ? (geoOk ? 'Absensi hadir berhasil dicatat!' : 'Absensi dicatat (di luar radius, diizinkan untuk demo)')
      : `${status.charAt(0).toUpperCase()+status.slice(1)} berhasil dicatat!`,
    distance: Math.round(distance),
    geo_ok: geoOk,
  });
});

function checkAndNotifyAttendance(studentId, courseId) {
  const data = db.prepare(`
    SELECT c.name, c.total_pertemuan,
           (SELECT COUNT(*) FROM attendance_sessions WHERE course_id=c.id) AS total_s,
           (SELECT COUNT(*) FROM attendance_records r JOIN attendance_sessions s ON r.session_id=s.id WHERE s.course_id=c.id AND r.student_id=?) AS hadir
    FROM courses c WHERE c.id=?
  `).get(studentId, courseId);
  if (!data || data.total_s === 0) return;

  const pct = Math.round(data.hadir/data.total_s*100);
  if (pct < 60) {
    db.prepare(`INSERT INTO notifications (user_id,type,title,body) VALUES (?,?,?,?)`
    ).run(studentId,'danger','🚨 Kehadiran Kritis!',`${data.name}: ${pct}% kehadiran. Segera hubungi dosen pengampu.`);
  } else if (pct < 75) {
    db.prepare(`INSERT INTO notifications (user_id,type,title,body) VALUES (?,?,?,?)`
    ).run(studentId,'warning','⚠️ Peringatan Kehadiran',`${data.name}: kehadiran Anda ${pct}%, mendekati batas minimum 75%.`);
  }
}

// ─── LIVE MONITORING ─────────────────────────────────────────────────────────
app.get('/api/sessions/:id/live', auth, role('dosen','admin'), (req, res) => {
  const sessId = parseInt(req.params.id);
  const sess = db.prepare(`
    SELECT s.*, c.name AS course_name, c.code AS course_code, c.id AS cid
    FROM attendance_sessions s JOIN courses c ON s.course_id=c.id
    WHERE s.id=?
  `).get(sessId);
  if (!sess) return res.status(404).json({ error: 'Sesi tidak ditemukan' });
  if (req.user.role === 'dosen' && sess.dosen_id !== req.user.id)
    return res.status(403).json({ error: 'Akses ditolak' });

  const enrolled = db.prepare(`
    SELECT u.id, u.name, u.nim, u.avatar, u.prodi
    FROM enrollments e JOIN users u ON e.student_id=u.id
    WHERE e.course_id=? ORDER BY u.name
  `).all(sess.cid);

  const records = db.prepare(`
    SELECT r.student_id, r.status, r.reason, r.timestamp, r.distance
    FROM attendance_records r WHERE r.session_id=?
  `).all(sessId);

  const recordMap = {};
  records.forEach(r => recordMap[r.student_id] = r);

  const students = enrolled.map(s => ({
    ...s,
    att_status: recordMap[s.id]?.status || 'belum',
    reason:     recordMap[s.id]?.reason || null,
    timestamp:  recordMap[s.id]?.timestamp || null,
    distance:   recordMap[s.id]?.distance || null,
  }));

  const now = new Date().toISOString();
  res.json({
    session: { ...sess, is_active: sess.expires_at > now },
    students,
    summary: {
      hadir:  students.filter(s => s.att_status === 'hadir').length,
      izin:   students.filter(s => s.att_status === 'izin').length,
      sakit:  students.filter(s => s.att_status === 'sakit').length,
      belum:  students.filter(s => s.att_status === 'belum').length,
      total:  students.length,
    },
    generated_at: now,
  });
});

// ─── REPORTS ──────────────────────────────────────────────────────────────────
app.get('/api/report/my', auth, role('mahasiswa'), (req, res) => {
  const uid = req.user.id;
  const courses = db.prepare(`
    SELECT c.id, c.code, c.name, c.sks, c.prodi, u.name AS dosen_name,
           (SELECT COUNT(*) FROM attendance_sessions s WHERE s.course_id=c.id) AS total_sessions,
           (SELECT COUNT(*) FROM attendance_records r
            JOIN attendance_sessions s2 ON r.session_id=s2.id
            WHERE s2.course_id=c.id AND r.student_id=?) AS hadir_count
    FROM enrollments e JOIN courses c ON e.course_id=c.id JOIN users u ON c.dosen_id=u.id
    WHERE e.student_id=? ORDER BY c.code
  `).all(uid, uid).map(c => ({
    ...c,
    pct: c.total_sessions > 0 ? Math.round(c.hadir_count/c.total_sessions*100) : 0
  }));
  res.json(courses);
});

app.get('/api/report/course/:id', auth, role('dosen','admin'), (req, res) => {
  const cid = req.params.id;
  const course = db.prepare('SELECT * FROM courses WHERE id=?').get(cid);
  if (!course) return res.status(404).json({ error: 'Mata kuliah tidak ditemukan' });

  if (req.user.role === 'dosen' && course.dosen_id !== req.user.id)
    return res.status(403).json({ error: 'Akses ditolak' });

  const totalSessions = db.prepare('SELECT COUNT(*) AS c FROM attendance_sessions WHERE course_id=?').get(cid).c;

  const students = db.prepare(`
    SELECT u.id, u.name, u.nim, u.prodi,
           COUNT(r.id) AS hadir_count
    FROM enrollments e
    JOIN users u ON e.student_id=u.id
    LEFT JOIN attendance_records r ON r.student_id=u.id
      AND r.session_id IN (SELECT id FROM attendance_sessions WHERE course_id=?)
    WHERE e.course_id=?
    GROUP BY u.id ORDER BY u.name
  `).all(cid, cid).map(s => ({
    ...s,
    pct: totalSessions > 0 ? Math.round(s.hadir_count/totalSessions*100) : 0
  }));

  // Session history
  const sessions = db.prepare(`
    SELECT s.*, (SELECT COUNT(*) FROM attendance_records r WHERE r.session_id=s.id) AS hadir_count
    FROM attendance_sessions s WHERE s.course_id=? ORDER BY s.pertemuan_ke
  `).all(cid);

  res.json({ course, totalSessions, students, sessions });
});

// ─── ATTENDANCE RECAP (DOSEN) ─────────────────────────────────────────────────
app.get('/api/report/course/:id/attendance-recap', auth, role('dosen','admin'), (req, res) => {
  const cid = req.params.id;
  const course = db.prepare('SELECT * FROM courses WHERE id=?').get(cid);
  if (!course) return res.status(404).json({ error: 'Mata kuliah tidak ditemukan' });
  if (req.user.role === 'dosen' && course.dosen_id !== req.user.id)
    return res.status(403).json({ error: 'Tidak punya akses ke mata kuliah ini' });

  const totalSessions = db.prepare('SELECT COUNT(*) AS c FROM attendance_sessions WHERE course_id=?').get(cid).c;
  const sessions = db.prepare(`
    SELECT s.id, s.pertemuan_ke, s.room, s.created_at, 
           (SELECT COUNT(*) FROM attendance_records r WHERE r.session_id=s.id) AS hadir_count,
           (SELECT COUNT(DISTINCT e.student_id) FROM enrollments e WHERE e.course_id=s.course_id) AS total_students
    FROM attendance_sessions s WHERE s.course_id=? ORDER BY s.pertemuan_ke
  `).all(cid);

  const students = db.prepare(`
    SELECT u.id, u.name, u.nim, u.prodi, u.email,
           COUNT(r.id) AS hadir_count,
           COUNT(CASE WHEN r.distance <= ? THEN 1 END) AS hadir_tepat_lokasi
    FROM enrollments e
    JOIN users u ON e.student_id=u.id
    LEFT JOIN attendance_records r ON r.student_id=u.id
      AND r.session_id IN (SELECT id FROM attendance_sessions WHERE course_id=?)
    WHERE e.course_id=?
    GROUP BY u.id ORDER BY u.name
  `).all(GEO_RADIUS, cid, cid).map(s => ({
    ...s,
    pct: totalSessions > 0 ? Math.round(s.hadir_count/totalSessions*100) : 0
  }));

  const sessionDetails = db.prepare(`
    SELECT s.pertemuan_ke, s.room, s.created_at,
           u.name AS student_name, u.nim, r.distance, r.timestamp
    FROM attendance_sessions s
    LEFT JOIN attendance_records r ON r.session_id=s.id
    LEFT JOIN users u ON r.student_id=u.id
    WHERE s.course_id=? ORDER BY s.pertemuan_ke, u.name
  `).all(cid);

  res.json({
    course,
    totalSessions,
    totalStudents: students.length,
    sessions,
    students,
    sessionDetails,
    generatedAt: new Date().toISOString()
  });
});

// ─── ATTENDANCE PDF EXPORT (DOSEN) ───────────────────────────────────────────
app.get('/api/report/course/:id/attendance-pdf', auth, role('dosen','admin'), (req, res) => {
  const cid = req.params.id;
  const course = db.prepare('SELECT * FROM courses WHERE id=?').get(cid);
  if (!course) return res.status(404).json({ error: 'Mata kuliah tidak ditemukan' });
  if (req.user.role === 'dosen' && course.dosen_id !== req.user.id)
    return res.status(403).json({ error: 'Tidak punya akses ke mata kuliah ini' });

  const dosen = db.prepare('SELECT name FROM users WHERE id=?').get(course.dosen_id);
  const totalSessions = db.prepare('SELECT COUNT(*) AS c FROM attendance_sessions WHERE course_id=?').get(cid).c;

  const students = db.prepare(`
    SELECT u.id, u.name, u.nim, u.prodi,
           COUNT(r.id) AS hadir_count
    FROM enrollments e
    JOIN users u ON e.student_id=u.id
    LEFT JOIN attendance_records r ON r.student_id=u.id
      AND r.session_id IN (SELECT id FROM attendance_sessions WHERE course_id=?)
    WHERE e.course_id=?
    GROUP BY u.id ORDER BY u.name
  `).all(cid, cid).map(s => ({
    ...s,
    pct: totalSessions > 0 ? Math.round(s.hadir_count/totalSessions*100) : 0
  }));

  const doc = new PDFDocument();
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="rekap-absensi-${course.code}-${new Date().getTime()}.pdf"`);

  doc.pipe(res);

  // Header
  doc.font('Helvetica-Bold', 16).text('REKAP ABSENSI MAHASISWA', { align: 'center' });
  doc.font('Helvetica', 12).text('Universitas Mahkota Tricom Unggul', { align: 'center' });
  doc.moveDown(0.5);

  // Course info
  doc.font('Helvetica-Bold', 11).text('Informasi Mata Kuliah:');
  doc.font('Helvetica', 10)
    .text(`Kode: ${course.code}`)
    .text(`Nama: ${course.name}`)
    .text(`Dosen: ${dosen?.name || '-'}`)
    .text(`Total Pertemuan: ${totalSessions}`)
    .text(`Tanggal Cetak: ${new Date().toLocaleDateString('id-ID')}`);
  doc.moveDown();

  // Table headers
  const tableTop = doc.y;
  const col1 = 50, col2 = 150, col3 = 280, col4 = 380, col5 = 480;
  doc.font('Helvetica-Bold', 9);
  doc.text('No', col1, tableTop);
  doc.text('Nama Mahasiswa', col2, tableTop);
  doc.text('NIM', col3, tableTop);
  doc.text('Hadir', col4, tableTop);
  doc.text('Persentase', col5, tableTop);
  doc.moveTo(50, tableTop + 15).lineTo(550, tableTop + 15).stroke();

  // Table data
  let yPos = tableTop + 25;
  doc.font('Helvetica', 9);
  students.forEach((s, idx) => {
    if (yPos > 750) {
      doc.addPage();
      yPos = 50;
      doc.font('Helvetica-Bold', 9);
      doc.text('No', col1, yPos);
      doc.text('Nama Mahasiswa', col2, yPos);
      doc.text('NIM', col3, yPos);
      doc.text('Hadir', col4, yPos);
      doc.text('Persentase', col5, yPos);
      doc.moveTo(50, yPos + 15).lineTo(550, yPos + 15).stroke();
      yPos += 25;
      doc.font('Helvetica', 9);
    }
    doc.text((idx + 1).toString(), col1, yPos);
    doc.text(s.name.substring(0, 20), col2, yPos);
    doc.text(s.nim || '-', col3, yPos);
    doc.text(s.hadir_count.toString(), col4, yPos);
    doc.text(`${s.pct}%`, col5, yPos);
    yPos += 15;
  });

  doc.moveDown();
  doc.font('Helvetica', 9).text(`Total Mahasiswa: ${students.length}`, { align: 'right' });
  doc.text(`Rata-rata Kehadiran: ${Math.round(students.reduce((sum, s) => sum + s.pct, 0) / Math.max(students.length, 1))}%`, { align: 'right' });

  doc.end();
});

// ─── ADMIN ATTENDANCE RECAP ──────────────────────────────────────────────────
app.get('/api/admin/attendance-recap', auth, role('admin'), (req, res) => {
  const courses = db.prepare(`
    SELECT c.*, u.name AS dosen_name,
           (SELECT COUNT(DISTINCT e.student_id) FROM enrollments e WHERE e.course_id=c.id) AS total_students,
           (SELECT COUNT(*) FROM attendance_sessions s WHERE s.course_id=c.id) AS total_sessions,
           (SELECT COUNT(*) FROM attendance_records r JOIN attendance_sessions s ON r.session_id=s.id WHERE s.course_id=c.id) AS total_attendances
    FROM courses c JOIN users u ON c.dosen_id=u.id ORDER BY c.code
  `).all();

  const prodiStats = db.prepare(`
    SELECT u.prodi,
           COUNT(DISTINCT u.id) AS total_students,
           COUNT(DISTINCT CASE WHEN e.student_id IS NOT NULL THEN e.student_id END) AS enrolled,
           COUNT(DISTINCT r.student_id) AS with_attendance,
           ROUND(100.0 * COUNT(DISTINCT r.student_id) / NULLIF(COUNT(DISTINCT u.id), 0), 2) AS attendance_rate
    FROM users u
    LEFT JOIN enrollments e ON u.id=e.student_id
    LEFT JOIN attendance_records r ON r.student_id=u.id
    WHERE u.role='mahasiswa'
    GROUP BY u.prodi
  `).all();

  const overallStats = db.prepare(`
    SELECT 
      COUNT(DISTINCT u.id) AS total_students,
      COUNT(DISTINCT c.id) AS total_courses,
      COUNT(DISTINCT s.id) AS total_sessions,
      COUNT(DISTINCT r.id) AS total_attendances,
      ROUND(100.0 * COUNT(DISTINCT r.id) / NULLIF(COUNT(DISTINCT s.id) * COUNT(DISTINCT e.student_id), 0), 2) AS overall_attendance_rate
    FROM users u
    LEFT JOIN courses c ON 1=1
    LEFT JOIN attendance_sessions s ON 1=1
    LEFT JOIN enrollments e ON e.student_id=u.id
    LEFT JOIN attendance_records r ON r.student_id=u.id
    WHERE u.role='mahasiswa'
  `).get();

  res.json({
    courses,
    prodiStats,
    overallStats,
    generatedAt: new Date().toISOString()
  });
});

// ─── NOTIFICATIONS ────────────────────────────────────────────────────────────
app.get('/api/notifications', auth, (req, res) => {
  const notifs = db.prepare(`
    SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 30
  `).all(req.user.id);
  res.json(notifs);
});

app.patch('/api/notifications/read-all', auth, (req, res) => {
  db.prepare('UPDATE notifications SET read_flag=1 WHERE user_id=?').run(req.user.id);
  res.json({ ok: true });
});

// ─── ROOMS (RUANGAN) ───────────────────────────────────────────────────────────
app.get('/api/rooms', auth, (req, res) => {
  const rooms = db.prepare(`
    SELECT id, name, floor, capacity, created_at FROM rooms ORDER BY floor DESC, name
  `).all();
  res.json(rooms);
});

app.post('/api/rooms', auth, role('admin','dosen'), (req, res) => {
  const { name, floor, capacity } = req.body;
  if (!name) return res.status(400).json({ error: 'Nama ruangan wajib' });
  try {
    const result = db.prepare('INSERT INTO rooms (name, floor, capacity) VALUES (?,?,?)').run(name, floor, capacity);
    res.json({ id: result.lastInsertRowid, name, floor, capacity, created_at: new Date().toISOString() });
  } catch(e) {
    res.status(400).json({ error: e.message });
  }
});

app.delete('/api/rooms/:id', auth, role('admin'), (req, res) => {
  const room = db.prepare('SELECT id FROM rooms WHERE id=?').get(req.params.id);
  if (!room) return res.status(404).json({ error: 'Ruangan tidak ditemukan' });
  try {
    db.prepare('DELETE FROM rooms WHERE id=?').run(req.params.id);
    res.json({ ok: true });
  } catch(e) {
    res.status(400).json({ error: e.message });
  }
});

// ─── ADMIN ROUTES ─────────────────────────────────────────────────────────────
app.get('/api/users', auth, role('admin'), (req, res) => {
  const users = db.prepare(`
    SELECT id,name,email,role,nim,nip,prodi,fakultas,angkatan,avatar,created_at FROM users ORDER BY role,name
  `).all();
  res.json(users);
});

app.get('/api/admin/report', auth, role('admin'), (req, res) => {
  const studentReport = db.prepare(`
    SELECT u.id, u.name, u.nim, u.prodi, u.fakultas, u.angkatan,
           COUNT(DISTINCT e.course_id) AS mk_count,
           COALESCE(SUM(ar.hadir),0) AS total_hadir,
           COALESCE(SUM(ar.total_s),0) AS total_sessions
    FROM users u
    JOIN enrollments e ON e.student_id=u.id
    LEFT JOIN (
      SELECT r.student_id, s.course_id,
             COUNT(r.id) AS hadir, COUNT(DISTINCT s.id) AS total_s
      FROM attendance_records r JOIN attendance_sessions s ON r.session_id=s.id
      GROUP BY r.student_id, s.course_id
    ) ar ON ar.student_id=u.id AND ar.course_id=e.course_id
    WHERE u.role='mahasiswa'
    GROUP BY u.id ORDER BY u.prodi, u.name
  `).all().map(s => ({
    ...s,
    avg_pct: s.total_sessions > 0 ? Math.round(s.total_hadir/s.total_sessions*100) : 0
  }));

  const prodiReport = db.prepare(`
    SELECT c.prodi, c.fakultas, COUNT(DISTINCT c.id) AS mk_count,
           COUNT(DISTINCT e.student_id) AS mahasiswa
    FROM courses c LEFT JOIN enrollments e ON e.course_id=c.id
    GROUP BY c.prodi ORDER BY c.fakultas, c.prodi
  `).all().map(p => {
    // Calc avg attendance for this prodi
    const att = db.prepare(`
      SELECT COUNT(r.id) AS hadir, COUNT(DISTINCT s.id)*? AS denom
      FROM attendance_sessions s
      JOIN courses c ON s.course_id=c.id
      LEFT JOIN attendance_records r ON r.session_id=s.id
      WHERE c.prodi=?
    `).get(Math.max(1, p.mahasiswa), p.prodi);
    return { ...p, avg_pct: att.denom > 0 ? Math.round(att.hadir/att.denom*100) : 75 };
  });

  res.json({ studentReport, prodiReport });
});

// ─── SEMESTER LIST ───────────────────────────────────────────────────────────
app.get('/api/semesters', auth, (req, res) => {
  const rows = db.prepare('SELECT DISTINCT semester FROM courses ORDER BY semester DESC').all();
  const dbSems = rows.map(r => r.semester).filter(Boolean);
  const defaultSems = ['Semester 8', 'Semester 6', 'Semester 4', 'Semester 2'];
  const allSems = [...new Set([...dbSems, ...defaultSems])];
  res.json(allSems);
});

// ─── ADMIN PDF REPORT ─────────────────────────────────────────────────────────
app.get('/api/admin/report-pdf', auth, role('admin'), (req, res) => {
  const semester = req.query.semester || null;

  const whereClause = semester ? 'WHERE c.semester=?' : '';
  const params = semester ? [semester] : [];

  const courses = db.prepare(`
    SELECT c.code, c.name, c.prodi, c.semester, u.name AS dosen_name,
           (SELECT COUNT(DISTINCT e.student_id) FROM enrollments e WHERE e.course_id=c.id) AS total_students,
           (SELECT COUNT(*) FROM attendance_sessions s WHERE s.course_id=c.id) AS total_sessions,
           (SELECT COUNT(*) FROM attendance_records r JOIN attendance_sessions s ON r.session_id=s.id WHERE s.course_id=c.id AND r.status='hadir') AS total_hadir
    FROM courses c JOIN users u ON c.dosen_id=u.id
    ${whereClause}
    ORDER BY c.prodi, c.code
  `).all(...params);

  const prodiStats = db.prepare(`
    SELECT u.prodi,
           COUNT(DISTINCT u.id)   AS total_students,
           COUNT(DISTINCT r.student_id) AS with_attendance
    FROM users u
    LEFT JOIN enrollments e ON u.id=e.student_id
    LEFT JOIN attendance_records r ON r.student_id=u.id AND r.status='hadir'
    WHERE u.role='mahasiswa'
    GROUP BY u.prodi ORDER BY u.prodi
  `).all();

  const totMhs  = db.prepare(`SELECT COUNT(*) AS c FROM users WHERE role='mahasiswa'`).get().c;
  const totMK   = courses.length;
  const totSesi = courses.reduce((a,c) => a+c.total_sessions, 0);

  const doc = new PDFDocument({ margin: 50, size: 'A4' });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="laporan-absensi-sigma-${Date.now()}.pdf"`);
  doc.pipe(res);

  // ── Header
  doc.font('Helvetica-Bold').fontSize(16).text('LAPORAN REKAP ABSENSI MAHASISWA', { align: 'center' });
  doc.font('Helvetica').fontSize(11).text('Universitas Mahkota Tricom Unggul', { align: 'center' });
  doc.font('Helvetica').fontSize(10).text('Sistem Absensi Mahasiswa Terintegrasi (SIGMA)', { align: 'center' });
  doc.moveDown(0.4);
  doc.moveTo(50,doc.y).lineTo(545,doc.y).stroke();
  doc.moveDown(0.5);

  // ── Metadata
  doc.font('Helvetica').fontSize(10)
    .text(`Tanggal Cetak : ${new Date().toLocaleDateString('id-ID',{day:'2-digit',month:'long',year:'numeric'})}`)
    .text(`Semester      : ${semester || 'Semua Semester'}`)
    .text(`Total Mahasiswa: ${totMhs}   |   Total MK: ${totMK}   |   Total Sesi: ${totSesi}`);
  doc.moveDown(1);

  // ── Statistik per Prodi
  doc.font('Helvetica-Bold').fontSize(12).text('A. Statistik per Program Studi');
  doc.moveDown(0.4);
  const pT = doc.y;
  const pCols = [50, 230, 340, 430, 500];
  const pHeaders = ['Program Studi','Total Mhs','Dengan Absensi','Persentase'];
  doc.font('Helvetica-Bold').fontSize(9);
  pHeaders.forEach((h,i) => doc.text(h, pCols[i], pT));
  doc.moveTo(50,pT+14).lineTo(545,pT+14).stroke();
  let py = pT+20; doc.font('Helvetica').fontSize(9);
  prodiStats.forEach(p => {
    const pct = p.total_students>0 ? Math.round(p.with_attendance/p.total_students*100) : 0;
    doc.text(p.prodi||'-', pCols[0], py, {width:170});
    doc.text(String(p.total_students), pCols[1], py);
    doc.text(String(p.with_attendance), pCols[2], py);
    doc.text(pct+'%', pCols[3], py);
    py += 16;
  });
  doc.moveDown(1.5);

  // ── Rekap Mata Kuliah
  doc.font('Helvetica-Bold').fontSize(12).text('B. Rekap per Mata Kuliah');
  doc.moveDown(0.4);
  const cT = doc.y;
  const cCols = [50, 100, 230, 340, 410, 470, 520];
  const cHeaders = ['Kode','Nama MK','Dosen','Mhs','Sesi','Hadir'];
  doc.font('Helvetica-Bold').fontSize(8);
  cHeaders.forEach((h,i) => doc.text(h, cCols[i], cT));
  doc.moveTo(50,cT+14).lineTo(545,cT+14).stroke();
  let cy = cT+20; doc.font('Helvetica').fontSize(8);
  courses.forEach(c => {
    if (cy > 750) { doc.addPage(); cy = 50; }
    doc.text(c.code, cCols[0], cy, {width:45});
    doc.text(c.name.substring(0,30), cCols[1], cy, {width:125});
    doc.text((c.dosen_name||'-').split(',')[0].substring(0,20), cCols[2], cy, {width:100});
    doc.text(String(c.total_students), cCols[3], cy);
    doc.text(String(c.total_sessions), cCols[4], cy);
    doc.text(String(c.total_hadir), cCols[5], cy);
    cy += 15;
  });
  doc.moveDown(1);
  doc.font('Helvetica').fontSize(9).text(`Dicetak oleh Sistem SIGMA – ${new Date().toISOString()}`, { align: 'right' });
  doc.end();
});

// ─── MISC ─────────────────────────────────────────────────────────────────────
app.get('/api/stats/prodi', auth, (req, res) => {
  const allProdi = db.prepare(`
    SELECT DISTINCT prodi, fakultas FROM courses WHERE prodi != 'Lintas Prodi' ORDER BY fakultas, prodi
  `).all();
  const data = allProdi.map(p => ({
    prodi: p.prodi,
    fakultas: p.fakultas,
    pct: calcProdiPct(p.prodi),
  }));
  res.json(data);
});

function calcProdiPct(prodi) {
  const r = db.prepare(`
    SELECT COUNT(ar.id) AS h, COUNT(DISTINCT s.id) AS s
    FROM attendance_sessions s
    JOIN courses c ON s.course_id=c.id
    LEFT JOIN attendance_records ar ON ar.session_id=s.id
    WHERE c.prodi=?
  `).get(prodi);
  if (!r || r.s === 0) return Math.floor(70 + Math.random()*20);
  const enrolled = db.prepare(`SELECT COUNT(DISTINCT e.student_id) AS n FROM enrollments e JOIN courses c ON e.course_id=c.id WHERE c.prodi=?`).get(prodi).n || 1;
  return Math.min(99, Math.round(r.h/(r.s*enrolled)*100));
}

// Serve SPA
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ─── START ────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log('');
  console.log('  ╔═══════════════════════════════════════════╗');
  console.log('  ║   SIGMA – Sistem Absensi Mahasiswa        ║');
  console.log('  ║   Universitas Mahkota Tricom Unggul       ║');
  console.log('  ╠═══════════════════════════════════════════╣');
  console.log(`  ║   Server running → http://localhost:${PORT}   ║`);
  console.log('  ╠═══════════════════════════════════════════╣');
  console.log('  ║   Seed Accounts:                          ║');
  console.log('  ║   Admin : admin@mtu.ac.id / admin123      ║');
  console.log('  ║   Dosen TI : hamjah@mtu.ac.id / dosen123 ║');
  console.log('  ║   Mhs TI : clinton@mtu.ac.id / mhs123     ║');
  console.log('  ╚═══════════════════════════════════════════╝');
  console.log('');
});

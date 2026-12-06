'use strict';
/**
 * Camada de banco de dados (SQLite nativo do Node.js — node:sqlite).
 * O arquivo fica em data/escola.db (ou no caminho de DB_PATH).
 */
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const SCHEMA_VERSION = 1;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','secretaria','consulta')),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS classes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  grade TEXT NOT NULL DEFAULT '',
  shift TEXT NOT NULL CHECK (shift IN ('Manhã','Tarde','Noite','Integral')),
  year INTEGER NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_classes_name_year ON classes(lower(name), year);

CREATE TABLE IF NOT EXISTS students (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  enrollment TEXT,
  class_id INTEGER REFERENCES classes(id),
  status TEXT NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','inativo','transferido')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_students_enrollment ON students(enrollment) WHERE enrollment IS NOT NULL AND enrollment <> '';
CREATE INDEX IF NOT EXISTS ix_students_class ON students(class_id);

CREATE TABLE IF NOT EXISTS student_transfers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id),
  from_class_id INTEGER REFERENCES classes(id),
  to_class_id INTEGER REFERENCES classes(id),
  date TEXT NOT NULL,
  user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS attendance_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id INTEGER NOT NULL REFERENCES classes(id),
  date TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_by INTEGER,
  updated_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (class_id, date)
);
CREATE INDEX IF NOT EXISTS ix_att_sessions_date ON attendance_sessions(date);

CREATE TABLE IF NOT EXISTS attendance_records (
  session_id INTEGER NOT NULL REFERENCES attendance_sessions(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES students(id),
  status TEXT NOT NULL CHECK (status IN ('P','A','J')),
  note TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (session_id, student_id)
);
CREATE INDEX IF NOT EXISTS ix_att_records_student ON attendance_records(student_id);

CREATE TABLE IF NOT EXISTS calendar_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('feriado','ferias','recesso','sem_aula','evento')),
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_calendar_dates ON calendar_events(start_date, end_date);

CREATE TABLE IF NOT EXISTS school_years (
  year INTEGER PRIMARY KEY,
  start_date TEXT,
  end_date TEXT
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL DEFAULT (datetime('now')),
  user_id INTEGER,
  username TEXT,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  details TEXT
);
CREATE INDEX IF NOT EXISTS ix_audit_ts ON audit_log(ts);

CREATE TABLE IF NOT EXISTS ai_conversations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT 'Nova conversa',
  context TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS ai_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id INTEGER NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user','assistant')),
  content TEXT NOT NULL,
  blocks TEXT NOT NULL DEFAULT '[]',
  meta TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_ai_messages_conv ON ai_messages(conversation_id);
`;

/** Tabelas incluídas em backup/restauração (ordem respeita chaves estrangeiras). */
const BACKUP_TABLES = [
  'users', 'classes', 'students', 'student_transfers', 'attendance_sessions',
  'attendance_records', 'calendar_events', 'school_years', 'audit_log',
  'ai_conversations', 'ai_messages',
];

function open(dbPath) {
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA synchronous = NORMAL;');
  }
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  db.prepare("INSERT OR IGNORE INTO meta(key, value) VALUES ('schema_version', ?)").run(String(SCHEMA_VERSION));
  return db;
}

/** Executa fn dentro de uma transação (com rollback automático em caso de erro). */
function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* já revertida */ }
    throw err;
  }
}

/** Converte objetos com protótipo nulo (retornados pelo node:sqlite) em objetos simples. */
function plain(row) { return row ? { ...row } : row; }
function all(db, sql, ...params) { return db.prepare(sql).all(...params).map(plain); }
function get(db, sql, ...params) { return plain(db.prepare(sql).get(...params)); }
function run(db, sql, ...params) { return db.prepare(sql).run(...params); }

function audit(db, user, action, entity, entityId, details) {
  run(db,
    'INSERT INTO audit_log(user_id, username, action, entity, entity_id, details) VALUES (?,?,?,?,?,?)',
    user ? user.id : null, user ? user.username : null, action, entity,
    entityId == null ? null : String(entityId), details == null ? null : JSON.stringify(details));
}

module.exports = { open, tx, all, get, run, audit, BACKUP_TABLES, SCHEMA_VERSION };

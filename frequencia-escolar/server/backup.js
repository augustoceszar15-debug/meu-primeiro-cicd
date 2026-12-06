'use strict';
/** Backup e restauração (JSON completo + cópias automáticas do arquivo SQLite). */
const fs = require('node:fs');
const path = require('node:path');
const { all, run, tx, BACKUP_TABLES, SCHEMA_VERSION } = require('./db');

const FORMAT = 'frequencia-escolar-backup';

function exportJSON(db) {
  const data = {};
  for (const t of BACKUP_TABLES) data[t] = all(db, `SELECT * FROM ${t}`);
  return { formato: FORMAT, versao: SCHEMA_VERSION, geradoEm: new Date().toISOString(), dados: data };
}

function validateBackup(obj) {
  if (!obj || obj.formato !== FORMAT || typeof obj.dados !== 'object') throw new Error('Arquivo de backup inválido ou de outro sistema.');
  if (Number(obj.versao) > SCHEMA_VERSION) throw new Error('Backup gerado por uma versão mais nova do sistema.');
  for (const t of BACKUP_TABLES) {
    if (obj.dados[t] !== undefined && !Array.isArray(obj.dados[t])) throw new Error(`Tabela "${t}" inválida no backup.`);
  }
  if (!Array.isArray(obj.dados.users) || !obj.dados.users.some((u) => u.role === 'admin' && u.active)) {
    throw new Error('O backup não contém nenhum administrador ativo; a restauração deixaria o sistema inacessível.');
  }
}

function importJSON(db, obj) {
  validateBackup(obj);
  const columns = {};
  for (const t of BACKUP_TABLES) columns[t] = new Set(all(db, `PRAGMA table_info(${t})`).map((c) => c.name));
  tx(db, () => {
    db.exec('PRAGMA defer_foreign_keys = ON');
    for (const t of [...BACKUP_TABLES].reverse()) run(db, `DELETE FROM ${t}`);
    run(db, 'DELETE FROM sessions');
    for (const t of BACKUP_TABLES) {
      for (const row of obj.dados[t] || []) {
        const keys = Object.keys(row).filter((k) => columns[t].has(k));
        if (!keys.length) continue;
        run(db, `INSERT INTO ${t} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`, ...keys.map((k) => row[k]));
      }
    }
  });
  const counts = {};
  for (const t of BACKUP_TABLES) counts[t] = (obj.dados[t] || []).length;
  return counts;
}

/** Cópia consistente do banco (VACUUM INTO) para a pasta de backups. */
function snapshot(db, dir, reason = 'auto') {
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const file = path.join(dir, `escola-${stamp}-${reason}.db`);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  prune(dir, Number(process.env.BACKUPS_MANTER || 30));
  return file;
}

function prune(dir, keep) {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.db')).sort();
  while (files.length > keep) fs.unlinkSync(path.join(dir, files.shift()));
}

function listSnapshots(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.db')).sort().reverse()
    .map((f) => ({ arquivo: f, tamanho: fs.statSync(path.join(dir, f)).size }));
}

module.exports = { exportJSON, importJSON, validateBackup, snapshot, listSnapshots };

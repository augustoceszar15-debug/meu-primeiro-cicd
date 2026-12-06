'use strict';
/** Ponto de entrada: carrega configuração (.env), abre o banco, agenda backups e inicia o servidor. */
const fs = require('node:fs');
const path = require('node:path');

// Carrega variáveis do arquivo .env (sem dependências externas). Variáveis já definidas têm prioridade.
const envFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}

const dbm = require('./db');
const backup = require('./backup');
const { createApp } = require('./app');
const ai = require('./ai');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const DEMO = process.argv.includes('--demo');
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, DEMO ? 'demo.db' : 'escola.db');
const BACKUP_DIR = process.env.BACKUP_DIR || path.join(DATA_DIR, DEMO ? 'backups-demo' : 'backups');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

const db = dbm.open(DB_PATH);

function autoBackup() {
  try { backup.snapshot(db, BACKUP_DIR, 'auto'); } catch (e) { console.error('Falha no backup automático:', e.message); }
}
autoBackup();
setInterval(autoBackup, 24 * 3600 * 1000).unref();

const app = createApp({ db, backupDir: BACKUP_DIR });
const server = app.listen(PORT, HOST, () => {
  const st = ai.status();
  console.log(`Frequência Escolar rodando em http://localhost:${PORT}`);
  console.log(`Banco de dados: ${DB_PATH}`);
  console.log(`Backups automáticos: ${BACKUP_DIR}`);
  console.log(`Assistente IA: ${st.provedor === 'openai' ? `OpenAI (${st.modelo})` : 'motor local (defina OPENAI_API_KEY no .env para usar a OpenAI)'}`);
});

function shutdown() {
  server.close(() => { try { db.close(); } catch { /* já fechado */ } process.exit(0); });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

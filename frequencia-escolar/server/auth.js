'use strict';
/** Autenticação: senhas com scrypt, sessões por cookie HttpOnly, controle de permissões. */
const crypto = require('node:crypto');
const { get, run, all } = require('./db');

const COOKIE = 'freq_sessao';
const SESSION_HOURS = Number(process.env.SESSAO_HORAS || 12);

const ROLES = {
  admin: 'Administrador',
  secretaria: 'Secretaria (chamadas e cadastros)',
  consulta: 'Consulta (somente leitura)',
};

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function verifyPassword(password, stored) {
  const [alg, saltHex, hashHex] = String(stored).split('$');
  if (alg !== 'scrypt' || !saltHex || !hashHex) return false;
  const hash = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), 64, { N: 16384, r: 8, p: 1 });
  const expected = Buffer.from(hashHex, 'hex');
  return expected.length === hash.length && crypto.timingSafeEqual(expected, hash);
}

function validatePassword(pw) {
  if (typeof pw !== 'string' || pw.length < 8) return 'A senha deve ter pelo menos 8 caracteres.';
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'A senha deve conter letras e números.';
  return null;
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function createSession(db, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_HOURS * 3600 * 1000).toISOString();
  run(db, 'INSERT INTO sessions(token_hash, user_id, expires_at) VALUES (?,?,?)', sha256(token), userId, expires);
  run(db, "DELETE FROM sessions WHERE expires_at < ?", new Date().toISOString());
  return { token, expires };
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function cookieHeader(req, token, expires) {
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https' || process.env.COOKIE_SEGURO === '1';
  const parts = [`${COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Strict'];
  if (expires) parts.push(`Expires=${new Date(expires).toUTCString()}`);
  else parts.push('Max-Age=0');
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

function userFromRequest(db, req) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (!token) return null;
  const row = get(db, `SELECT u.id, u.username, u.name, u.role, u.active, s.expires_at, s.token_hash
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`, sha256(token));
  if (!row || !row.active || row.expires_at < new Date().toISOString()) return null;
  return { id: row.id, username: row.username, name: row.name, role: row.role, tokenHash: row.token_hash };
}

function destroySession(db, tokenHash) { run(db, 'DELETE FROM sessions WHERE token_hash = ?', tokenHash); }

/** Limite simples de tentativas de login por IP+usuário (proteção contra força bruta). */
const attempts = new Map();
function loginAllowed(key) {
  const now = Date.now();
  const a = attempts.get(key);
  if (!a || now - a.first > 15 * 60 * 1000) return true;
  return a.count < 8;
}
function loginFailed(key) {
  const now = Date.now();
  const a = attempts.get(key);
  if (!a || now - a.first > 15 * 60 * 1000) attempts.set(key, { first: now, count: 1 });
  else a.count += 1;
}
function loginOk(key) { attempts.delete(key); }

function hasUsers(db) { return !!get(db, 'SELECT 1 AS x FROM users LIMIT 1'); }

/** Middlewares */
function requireAuth(db) {
  return (req, res, next) => {
    const user = userFromRequest(db, req);
    if (!user) return res.status(401).json({ error: 'Sessão expirada ou não autenticada. Entre novamente.' });
    req.user = user;
    next();
  };
}

const CAN = {
  admin: new Set(['ler', 'chamada', 'cadastro', 'calendario', 'usuarios', 'backup', 'auditoria', 'ia']),
  secretaria: new Set(['ler', 'chamada', 'cadastro', 'calendario', 'ia']),
  consulta: new Set(['ler', 'ia']),
};
function can(user, perm) { return !!user && CAN[user.role] && CAN[user.role].has(perm); }
function requirePerm(perm) {
  return (req, res, next) => (can(req.user, perm) ? next()
    : res.status(403).json({ error: 'Seu perfil de acesso não tem permissão para esta ação.' }));
}

function listUsers(db) { return all(db, 'SELECT id, username, name, role, active, created_at FROM users ORDER BY name'); }

module.exports = {
  COOKIE, ROLES, hashPassword, verifyPassword, validatePassword, createSession, userFromRequest, destroySession,
  cookieHeader, loginAllowed, loginFailed, loginOk, hasUsers, requireAuth, requirePerm, can, listUsers, sha256,
};

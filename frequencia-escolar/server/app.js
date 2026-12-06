'use strict';
/** Aplicação HTTP (Express) — API REST + arquivos estáticos. */
const path = require('node:path');
const express = require('express');
const dbm = require('./db');
const { all, get, run, audit } = dbm;
const D = require('./dates');
const S = require('./stats');
const svc = require('./services');
const auth = require('./auth');
const reports = require('./reports');
const exporter = require('./export');
const backup = require('./backup');
const ai = require('./ai');

function createApp({ db, backupDir }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');

  // Cabeçalhos de segurança
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'",
    });
    next();
  });

  app.use('/api', express.json({ limit: '50mb' }));
  // Proteção CSRF: requisições que alteram dados precisam ser JSON (formulários de outros sites não conseguem enviar).
  app.use('/api', (req, res, next) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && !req.is('application/json')) {
      return res.status(415).json({ error: 'Requisição inválida.' });
    }
    res.set('Cache-Control', 'no-store');
    next();
  });

  const wrap = (fn) => async (req, res) => {
    try {
      const out = await fn(req, res);
      if (out !== undefined && !res.headersSent) res.json(out);
    } catch (e) {
      if (e instanceof svc.AppError || e.status) {
        return res.status(e.status || 400).json({ error: e.message, ...(e.chamada_id ? { chamada_id: e.chamada_id } : {}) });
      }
      console.error(e);
      res.status(500).json({ error: 'Erro interno. Nenhuma alteração parcial foi salva.' });
    }
  };
  const need = auth.requirePerm;
  const period = (q) => D.resolvePeriod(q.period || 'personalizado', q.ref, q.from || q.ref || D.today(), q.to || q.ref || D.today());

  /* ----------------------------- público ----------------------------- */
  app.get('/api/setup', wrap(() => ({ precisaConfigurar: !auth.hasUsers(db) })));

  app.post('/api/setup', wrap((req, res) => {
    if (auth.hasUsers(db)) throw new svc.AppError(409, 'O sistema já foi configurado.');
    const { name, username, password, escola } = req.body || {};
    const err = auth.validatePassword(password);
    if (err) throw new svc.AppError(400, err);
    if (!svc.clean(name) || !/^[a-zA-Z0-9._-]{3,30}$/.test(username || '')) throw new svc.AppError(400, 'Informe nome e um usuário válido (3 a 30 letras, números, ponto, hífen).');
    const r = run(db, 'INSERT INTO users(username, name, password_hash, role) VALUES (?,?,?,?)', username, svc.clean(name), auth.hashPassword(password), 'admin');
    if (svc.clean(escola)) run(db, "INSERT OR REPLACE INTO meta(key, value) VALUES ('escola_nome', ?)", svc.clean(escola));
    const s = auth.createSession(db, Number(r.lastInsertRowid));
    res.set('Set-Cookie', auth.cookieHeader(req, s.token, s.expires));
    audit(db, { id: Number(r.lastInsertRowid), username }, 'configurar', 'sistema', null, { escola: svc.clean(escola) });
    return { ok: true };
  }));

  app.post('/api/login', wrap((req, res) => {
    const { username, password } = req.body || {};
    const key = `${req.ip}|${String(username).toLowerCase()}`;
    if (!auth.loginAllowed(key)) throw new svc.AppError(429, 'Muitas tentativas. Aguarde 15 minutos e tente novamente.');
    const u = get(db, 'SELECT * FROM users WHERE username = ?', String(username || ''));
    if (!u || !u.active || !auth.verifyPassword(String(password || ''), u.password_hash)) {
      auth.loginFailed(key);
      audit(db, null, 'login_falhou', 'usuario', null, { username: String(username || '').slice(0, 40), ip: req.ip });
      throw new svc.AppError(401, 'Usuário ou senha incorretos.');
    }
    auth.loginOk(key);
    const s = auth.createSession(db, u.id);
    res.set('Set-Cookie', auth.cookieHeader(req, s.token, s.expires));
    audit(db, u, 'login', 'usuario', u.id, { ip: req.ip });
    return { ok: true };
  }));

  app.post('/api/logout', wrap((req, res) => {
    const u = auth.userFromRequest(db, req);
    if (u) auth.destroySession(db, u.tokenHash);
    res.set('Set-Cookie', auth.cookieHeader(req, '', null));
    return { ok: true };
  }));

  /* ----------------------------- autenticado ----------------------------- */
  app.use('/api', auth.requireAuth(db));

  app.get('/api/me', wrap((req) => {
    const perms = ['ler', 'chamada', 'cadastro', 'calendario', 'usuarios', 'backup', 'auditoria', 'ia'].filter((p) => auth.can(req.user, p));
    const escola = get(db, "SELECT value FROM meta WHERE key = 'escola_nome'");
    return {
      usuario: { id: req.user.id, username: req.user.username, name: req.user.name, role: req.user.role, perfil: auth.ROLES[req.user.role] },
      permissoes: perms, hoje: D.today(), turnos: svc.SHIFTS, escola: escola ? escola.value : '', ia: ai.status(),
    };
  }));

  app.put('/api/me/senha', wrap((req) => {
    const { atual, nova } = req.body || {};
    const u = get(db, 'SELECT * FROM users WHERE id = ?', req.user.id);
    if (!auth.verifyPassword(String(atual || ''), u.password_hash)) throw new svc.AppError(400, 'Senha atual incorreta.');
    const err = auth.validatePassword(nova);
    if (err) throw new svc.AppError(400, err);
    run(db, 'UPDATE users SET password_hash = ? WHERE id = ?', auth.hashPassword(nova), u.id);
    run(db, 'DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?', u.id, req.user.tokenHash);
    audit(db, req.user, 'alterar_senha', 'usuario', u.id, null);
    return { ok: true };
  }));

  app.put('/api/config', need('usuarios'), wrap((req) => {
    const nome = svc.clean((req.body || {}).escola, 120);
    run(db, "INSERT OR REPLACE INTO meta(key, value) VALUES ('escola_nome', ?)", nome);
    audit(db, req.user, 'editar', 'configuracao', null, { escola: nome });
    return { ok: true };
  }));

  /* ----- usuários ----- */
  app.get('/api/usuarios', need('usuarios'), wrap(() => ({ usuarios: auth.listUsers(db), perfis: auth.ROLES })));
  app.post('/api/usuarios', need('usuarios'), wrap((req) => {
    const { name, username, password, role } = req.body || {};
    if (!svc.clean(name) || !/^[a-zA-Z0-9._-]{3,30}$/.test(username || '')) throw new svc.AppError(400, 'Informe nome e um usuário válido (3 a 30 caracteres: letras, números, ponto, hífen).');
    if (!auth.ROLES[role]) throw new svc.AppError(400, 'Perfil inválido.');
    const err = auth.validatePassword(password);
    if (err) throw new svc.AppError(400, err);
    if (get(db, 'SELECT id FROM users WHERE username = ?', username)) throw new svc.AppError(409, 'Já existe um usuário com esse login.');
    const r = run(db, 'INSERT INTO users(username, name, password_hash, role) VALUES (?,?,?,?)', username, svc.clean(name), auth.hashPassword(password), role);
    audit(db, req.user, 'criar', 'usuario', r.lastInsertRowid, { username, role });
    return { ok: true };
  }));
  app.put('/api/usuarios/:id', need('usuarios'), wrap((req) => {
    const u = get(db, 'SELECT * FROM users WHERE id = ?', Number(req.params.id));
    if (!u) throw new svc.AppError(404, 'Usuário não encontrado.');
    const b = req.body || {};
    const role = b.role && auth.ROLES[b.role] ? b.role : u.role;
    const active = b.active === undefined ? u.active : (b.active ? 1 : 0);
    if (u.id === req.user.id && (role !== 'admin' || !active)) throw new svc.AppError(400, 'Você não pode remover seu próprio acesso de administrador.');
    if (u.role === 'admin' && (role !== 'admin' || !active)) {
      const admins = get(db, "SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1").n;
      if (admins <= 1) throw new svc.AppError(400, 'É necessário manter pelo menos um administrador ativo.');
    }
    run(db, 'UPDATE users SET name = ?, role = ?, active = ? WHERE id = ?', svc.clean(b.name) || u.name, role, active, u.id);
    if (b.password) {
      const err = auth.validatePassword(b.password);
      if (err) throw new svc.AppError(400, err);
      run(db, 'UPDATE users SET password_hash = ? WHERE id = ?', auth.hashPassword(b.password), u.id);
    }
    if (!active || b.password) run(db, 'DELETE FROM sessions WHERE user_id = ?', u.id);
    audit(db, req.user, 'editar', 'usuario', u.id, { role, active, senhaRedefinida: !!b.password });
    return { ok: true };
  }));

  /* ----- dashboard ----- */
  app.get('/api/dashboard', need('ler'), wrap((req) => {
    const p = period(req.query);
    return S.dashboard(db, { from: p.from, to: p.to, classId: req.query.classId, shift: req.query.shift });
  }));

  /* ----- turmas ----- */
  app.get('/api/turmas', need('ler'), wrap((req) => svc.listClasses(db, { year: req.query.year, includeArchived: req.query.all === '1' })));
  app.post('/api/turmas', need('cadastro'), wrap((req) => svc.createClass(db, req.user, req.body || {})));
  app.put('/api/turmas/:id', need('cadastro'), wrap((req) => svc.updateClass(db, req.user, req.params.id, req.body || {})));
  app.delete('/api/turmas/:id', need('cadastro'), wrap((req) => { svc.deleteClass(db, req.user, req.params.id); return { ok: true }; }));

  app.get('/api/visao-geral', need('ler'), wrap((req) => {
    const classes = svc.listClasses(db, { year: req.query.year, includeArchived: req.query.all === '1' });
    const students = svc.listStudents(db, { status: req.query.status || 'ativo' });
    return classes.map((c) => ({ ...c, alunos: students.filter((s) => s.class_id === c.id).map((s) => ({ id: s.id, name: s.name, enrollment: s.enrollment, status: s.status })) }));
  }));

  /* ----- alunos ----- */
  app.get('/api/alunos', need('ler'), wrap((req) => svc.listStudents(db, { classId: req.query.classId, status: req.query.status, q: req.query.q })));
  app.get('/api/alunos/:id', need('ler'), wrap((req) => {
    const st = svc.getStudent(db, req.params.id);
    const y = req.query.ano || D.today().slice(0, 4);
    const rows = S.getRecords(db, { from: `${y}-01-01`, to: `${y}-12-31`, studentId: st.id });
    return { aluno: st, transferencias: svc.studentTransfers(db, st.id), resumo: S.summarize(rows), porMes: S.timeline(rows, 'mes'),
      faltas: rows.filter((r) => r.status !== 'P').map((r) => ({ data: r.date, turma: r.class_name, status: r.status })) };
  }));
  app.post('/api/alunos', need('cadastro'), wrap((req) => svc.createStudent(db, req.user, req.body || {})));
  app.post('/api/alunos/lote', need('cadastro'), wrap((req) => svc.createStudentsBulk(db, req.user, (req.body || {}).class_id, (req.body || {}).texto)));
  app.put('/api/alunos/:id', need('cadastro'), wrap((req) => svc.updateStudent(db, req.user, req.params.id, req.body || {})));
  app.post('/api/alunos/:id/transferir', need('cadastro'), wrap((req) => svc.transferStudent(db, req.user, req.params.id, (req.body || {}).class_id)));
  app.delete('/api/alunos/:id', need('cadastro'), wrap((req) => { svc.deleteStudent(db, req.user, req.params.id); return { ok: true }; }));

  /* ----- chamada ----- */
  app.get('/api/chamada', need('ler'), wrap((req) => svc.getRoll(db, req.query.classId, req.query.date)));
  app.get('/api/chamada/:id/resumo', need('ler'), wrap((req) => {
    if (!get(db, 'SELECT id FROM attendance_sessions WHERE id = ?', Number(req.params.id))) throw new svc.AppError(404, 'Chamada não encontrada.');
    return svc.rollSummary(db, Number(req.params.id));
  }));
  app.post('/api/chamada', need('chamada'), wrap((req) => svc.createRoll(db, req.user, req.body || {})));
  app.put('/api/chamada/:id', need('chamada'), wrap((req) => svc.updateRoll(db, req.user, req.params.id, req.body || {})));
  app.delete('/api/chamada/:id', need('usuarios'), wrap((req) => { svc.deleteRoll(db, req.user, req.params.id); return { ok: true }; }));
  app.get('/api/chamadas', need('ler'), wrap((req) => {
    const p = period(req.query);
    return svc.listRolls(db, { from: p.from, to: p.to, classId: req.query.classId });
  }));
  app.get('/api/dia', need('ler'), wrap((req) => {
    const d = req.query.data;
    if (!D.isValidDate(d)) throw new svc.AppError(400, 'Data inválida.');
    const rows = S.getRecords(db, { from: d, to: d });
    return { info: svc.dayInfo(db, d), chamadas: svc.listRolls(db, { from: d, to: d }), eventos: svc.listEvents(db, d, d),
      resumo: S.summarize(rows), pendentes: S.pendingClasses(db, d),
      ausentes: rows.filter((r) => r.status !== 'P').map((r) => ({ aluno: r.student_name, turma: r.class_name, status: r.status })) };
  }));

  /* ----- rankings e estatísticas ----- */
  function filteredRows(q) {
    const p = period(q);
    let rows = S.getRecords(db, { from: p.from, to: p.to, classId: q.classId, shift: q.shift, studentId: q.studentId });
    if (q.aluno) {
      const n = svc.normalize(q.aluno);
      rows = rows.filter((r) => svc.normalize(r.student_name).includes(n));
    }
    return { p, rows };
  }
  app.get('/api/ranking', need('ler'), wrap((req) => {
    const { p, rows } = filteredRows(req.query);
    return { periodo: p, resumo: S.summarize(rows), alunos: S.byStudent(rows), turmas: S.byClass(rows) };
  }));
  app.get('/api/estatisticas', need('ler'), wrap((req) => {
    const { p, rows } = filteredRows(req.query);
    const dias = D.diffDays(p.from, p.to);
    return {
      periodo: p, resumo: S.summarize(rows), medias: S.averages(rows),
      porAluno: S.byStudent(rows).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')),
      porTurma: S.byClass(rows).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')),
      porMes: S.timeline(rows, 'mes'), porSemana: dias <= 400 ? S.timeline(rows, 'semana') : [],
      porDiaSemana: [1, 2, 3, 4, 5, 6, 0].map((wd) => {
        const c = { P: 0, A: 0, J: 0, total: 0 };
        rows.forEach((r) => { if (D.weekday(r.date) === wd) { c[r.status] += 1; c.total += 1; } });
        return { dia: D.DIAS_SEMANA[wd], ...c, frequencia: S.pct(c.P + c.J, c.total) };
      }).filter((x) => x.total > 0),
    };
  }));

  /* ----- calendário ----- */
  app.get('/api/calendario', need('ler'), wrap((req) => svc.calendarYear(db, Number(req.query.ano) || Number(D.today().slice(0, 4)))));
  app.post('/api/calendario/eventos', need('calendario'), wrap((req) => svc.saveEvent(db, req.user, req.body || {})));
  app.put('/api/calendario/eventos/:id', need('calendario'), wrap((req) => svc.saveEvent(db, req.user, req.body || {}, req.params.id)));
  app.delete('/api/calendario/eventos/:id', need('calendario'), wrap((req) => { svc.deleteEvent(db, req.user, req.params.id); return { ok: true }; }));
  app.put('/api/ano-letivo/:ano', need('calendario'), wrap((req) => svc.setSchoolYear(db, req.user, req.params.ano, req.body || {})));

  /* ----- relatórios ----- */
  app.get('/api/relatorio', need('ler'), wrap((req) => reports.buildReport(db, req.query)));
  app.get('/api/relatorio/exportar', need('ler'), wrap(async (req, res) => {
    const r = reports.buildReport(db, req.query);
    const doc = reports.reportToDocument(r, req.user.name);
    const escola = reports.schoolName(db);
    if (escola) doc.subtitle = `${escola} — ${doc.subtitle}`;
    audit(db, req.user, 'exportar', 'relatorio', null, { formato: req.query.formato, descricao: r.descricao });
    return sendDoc(res, doc, req.query.formato, `${r.titulo} ${r.periodo.from}`);
  }));

  async function sendDoc(res, doc, formato, name) {
    const file = exporter.safeFilename(name);
    if (formato === 'xlsx') {
      const buf = await exporter.toXLSX(doc);
      res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${file}.xlsx"` });
      return res.end(buf);
    }
    const buf = await exporter.toPDF(doc);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${file}.pdf"` });
    return res.end(buf);
  }

  /* ----- backup ----- */
  app.get('/api/backup', need('backup'), wrap((req, res) => {
    const data = backup.exportJSON(db);
    audit(db, req.user, 'exportar', 'backup', null, null);
    res.set({ 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="backup-frequencia-${D.today()}.json"` });
    res.end(JSON.stringify(data));
  }));
  app.post('/api/backup/restaurar', need('backup'), wrap((req) => {
    backup.validateBackup(req.body);
    const safety = backupDir ? backup.snapshot(db, backupDir, 'antes-restauracao') : null;
    const counts = backup.importJSON(db, req.body);
    audit(db, req.user, 'restaurar', 'backup', null, { contagens: counts, copiaDeSeguranca: safety && path.basename(safety) });
    return { ok: true, contagens: counts, copiaDeSeguranca: safety && path.basename(safety) };
  }));
  app.get('/api/backup/copias', need('backup'), wrap(() => (backupDir ? backup.listSnapshots(backupDir) : [])));
  app.post('/api/backup/copias', need('backup'), wrap((req) => {
    if (!backupDir) throw new svc.AppError(400, 'Pasta de backups não configurada.');
    const f = backup.snapshot(db, backupDir, 'manual');
    audit(db, req.user, 'criar', 'backup', null, { arquivo: path.basename(f) });
    return { arquivo: path.basename(f) };
  }));
  app.get('/api/backup/copias/:arquivo', need('backup'), wrap((req, res) => {
    const name = path.basename(req.params.arquivo);
    if (!/^escola-[\w-]+\.db$/.test(name) || !backupDir) throw new svc.AppError(400, 'Arquivo inválido.');
    res.download(path.join(backupDir, name), name);
  }));

  /* ----- histórico de alterações ----- */
  app.get('/api/auditoria', need('auditoria'), wrap((req) => {
    const page = Math.max(1, Number(req.query.pagina) || 1);
    const where = []; const params = [];
    if (req.query.entidade) { where.push('entity = ?'); params.push(req.query.entidade); }
    if (req.query.acao) { where.push('action = ?'); params.push(req.query.acao); }
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = get(db, `SELECT COUNT(*) AS n FROM audit_log ${w}`, ...params).n;
    const rows = all(db, `SELECT * FROM audit_log ${w} ORDER BY id DESC LIMIT 50 OFFSET ?`, ...params, (page - 1) * 50);
    return { total, pagina: page, paginas: Math.max(1, Math.ceil(total / 50)), registros: rows.map((r) => ({ ...r, details: r.details ? JSON.parse(r.details) : null })) };
  }));

  /* ----- Assistente IA ----- */
  app.get('/api/ia/status', need('ia'), wrap(() => ai.status()));
  app.get('/api/ia/conversas', need('ia'), wrap((req) => ai.listConversations(db, req.user.id)));
  app.get('/api/ia/conversas/:id', need('ia'), wrap((req) => {
    const c = ai.getConversation(db, req.user.id, req.params.id);
    if (!c) throw new svc.AppError(404, 'Conversa não encontrada.');
    return c;
  }));
  app.delete('/api/ia/conversas/:id', need('ia'), wrap((req) => { ai.deleteConversation(db, req.user.id, req.params.id); return { ok: true }; }));
  app.post('/api/ia/perguntar', need('ia'), wrap((req) => ai.ask(db, req.user, {
    conversationId: (req.body || {}).conversa_id, question: (req.body || {}).pergunta, ui: (req.body || {}).filtros,
  })));
  app.get('/api/ia/exportar/:id', need('ia'), wrap(async (req, res) => {
    const doc = ai.messageToDocument(db, req.user.id, req.params.id);
    if (!doc) throw new svc.AppError(404, 'Mensagem não encontrada.');
    doc.generatedBy = req.user.name;
    return sendDoc(res, doc, req.query.formato, `assistente-ia-${D.today()}`);
  }));

  app.use('/api', (req, res) => res.status(404).json({ error: 'Rota não encontrada.' }));

  /* ----- arquivos estáticos ----- */
  app.get('/vendor/chart.umd.min.js', (req, res) => res.sendFile(path.join(__dirname, '..', 'node_modules', 'chart.js', 'dist', 'chart.umd.min.js')));
  app.use(express.static(path.join(__dirname, '..', 'public'), { index: 'index.html', maxAge: 0 }));
  app.get('*', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));
  return app;
}

module.exports = { createApp };

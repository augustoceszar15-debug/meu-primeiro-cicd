'use strict';
/** Testes do Assistente IA (motor local + integração OpenAI simulada) e da API HTTP (autenticação/permissões). */
process.env.HOJE = '2026-12-06';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { seed } = require('../server/seed-demo');
const dbm = require('../server/db');
const S = require('../server/stats');
const local = require('../server/ai/local');
const tools = require('../server/ai/tools');
const auth = require('../server/auth');
const { createApp } = require('../server/app');

const db = seed(':memory:', { until: '2026-12-06' });

test('ferramentas da IA são somente leitura e validam argumentos', () => {
  const before = dbm.get(db, 'SELECT COUNT(*) AS n FROM attendance_records').n;
  const bad = tools.runTool(db, 'ranking_alunos', { data_inicio: '2026-13-01', data_fim: '2026-12-31' });
  assert.equal(bad.ok, false);
  assert.match(bad.data.erro, /AAAA-MM-DD/);
  const unknown = tools.runTool(db, 'excluir_aluno', { id: 1 });
  assert.equal(unknown.ok, false);
  const inj = tools.runTool(db, 'buscar_aluno', { nome: "x' OR 1=1; DROP TABLE students; --" });
  assert.equal(inj.ok, true);
  assert.equal(dbm.get(db, 'SELECT COUNT(*) AS n FROM attendance_records').n, before);
  assert.ok(dbm.get(db, 'SELECT COUNT(*) AS n FROM students').n > 100);
});

test('IA local: números batem com o motor de estatísticas', () => {
  const rows = S.getRecords(db, { from: '2026-01-01', to: '2026-12-31' });
  const top = S.byStudent(rows)[0];
  const r = local.answer(db, 'Qual aluno mais faltou este ano?', {});
  assert.match(r.text, new RegExp(top.nome));
  assert.match(r.text, new RegExp(`${top.A} faltas`));
  const nov = S.summarize(S.getRecords(db, { from: '2026-11-01', to: '2026-11-30' }));
  const r2 = local.answer(db, 'Quantas faltas tivemos em novembro?', {});
  assert.match(r2.text, new RegExp(`${nov.A} faltas não justificadas`));
});

test('IA local: mantém contexto da conversa ("nela")', () => {
  const r1 = local.answer(db, 'Qual turma mais faltou no mês passado?', {});
  const rows = S.getRecords(db, { from: '2026-11-01', to: '2026-11-30' });
  const turma = S.byClass(rows)[0];
  assert.match(r1.text, new RegExp(turma.nome));
  const r2 = local.answer(db, 'E qual foi o aluno que mais faltou nela?', r1.context);
  const aluno = S.byStudent(rows.filter((x) => x.class_id === turma.class_id))[0];
  assert.match(r2.text, new RegExp(aluno.nome));
  assert.match(r2.text, new RegExp(turma.nome));
});

test('IA local: informa ausência de dados em vez de inventar', () => {
  const r = local.answer(db, 'Quantas faltas tivemos em março de 2019?', {});
  assert.match(r.text, /Não encontrei chamadas/);
  const r2 = local.answer(db, 'Quantos alunos faltaram hoje?', {});
  assert.match(r2.text, /férias/i);
});

test('IA local: entende variações de perguntas', () => {
  const cases = [
    ['Quais são os cinco alunos com maior quantidade de faltas?', /Os 5 alunos com mais faltas/],
    ['Compare a frequência do 7º e do 8º ano', /Comparação/],
    ['Compare esta semana com a semana anterior', /Comparação de períodos/],
    ['Qual foi a média de faltas por dia?', /Médias de faltas/],
    ['Qual foi o mês com maior quantidade de ausências?', /O mês com \*\*maior número de ausências\*\*/],
    ['Quais turmas precisam de maior atenção em relação à frequência?', /Turmas que precisam de atenção|Nenhuma turma se destaca/],
    ['Nossa frequência melhorou ou piorou nos últimos três meses?', /frequência/i],
    ['Faça uma análise geral da frequência escolar', /Interpretação/],
    ['Quantas faltas tivemos no primeiro semestre?', /1º semestre de 2026/],
    ['Quais alunos faltaram mais de cinco vezes em novembro?', /6 ou mais faltas/],
    ['Gere um relatório individual do aluno Daniel Pereira Nascimento', /Relatório individual — Daniel Pereira Nascimento/],
  ];
  for (const [q, re] of cases) assert.match(local.answer(db, q, {}).text, re, q);
});

/* ---------------- OpenAI simulada ---------------- */
function mockOpenAI() {
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const j = JSON.parse(body);
      calls.push({ auth: req.headers.authorization, body: j });
      const last = j.messages[j.messages.length - 1];
      res.setHeader('Content-Type', 'application/json');
      if (last.role === 'user') {
        return res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 't1', type: 'function', function: { name: 'ranking_alunos', arguments: JSON.stringify({ data_inicio: '2026-01-01', data_fim: '2026-12-31', limite: 1 }) } }] } }] }));
      }
      const data = JSON.parse(last.content);
      const a = data.alunos[0];
      return res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: `O aluno que mais faltou em 2026 foi **${a.aluno}**, com ${a.faltas} faltas.` } }] }));
    });
  });
  return new Promise((resolve) => server.listen(0, () => resolve({ server, calls, url: `http://127.0.0.1:${server.address().port}/v1` })));
}

test('IA com OpenAI (simulada): function calling, pseudonimização LGPD e restauração dos nomes', async () => {
  const { server, calls, url } = await mockOpenAI();
  process.env.OPENAI_API_KEY = 'sk-teste';
  process.env.OPENAI_BASE_URL = url;
  try {
    const ai = require('../server/ai');
    dbm.run(db, "INSERT OR IGNORE INTO users(id, username, name, password_hash, role) VALUES (99, 'ia', 'IA', 'x', 'consulta')");
    const top = S.byStudent(S.getRecords(db, { from: '2026-01-01', to: '2026-12-31' }))[0];
    const r = await ai.ask(db, { id: 99, username: 'ia' }, { question: `Quantas faltas teve ${top.nome} este ano? E quem mais faltou?` });
    assert.equal(r.mensagem.meta.provedor, 'openai');
    assert.match(r.mensagem.content, new RegExp(top.nome)); // nome real restaurado para o usuário
    assert.equal(calls[0].auth, 'Bearer sk-teste');
    const sent = JSON.stringify(calls.map((c) => c.body));
    assert.ok(!sent.includes(top.nome), 'o nome do aluno não pode ser enviado ao provedor');
    assert.ok(sent.includes(`Aluno#${top.student_id}`));
    assert.ok(r.mensagem.blocks.some((b) => b.type === 'table'));
    const doc = ai.messageToDocument(db, 99, r.mensagem.id);
    assert.ok(doc.sections.length >= 2);
  } finally {
    delete process.env.OPENAI_API_KEY; delete process.env.OPENAI_BASE_URL;
    server.close();
  }
});

/* ---------------- API HTTP ---------------- */
async function withServer(fn) {
  const db2 = dbm.open(':memory:');
  const app = createApp({ db: db2, backupDir: null });
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await fn(base, db2); } finally { server.close(); }
}
async function req(base, method, path, body, cookie, headers = {}) {
  const res = await fetch(base + path, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const c = res.headers.get('set-cookie');
  return { status: res.status, json: await res.json().catch(() => null), cookie: c ? c.split(';')[0] : null };
}

test('API: configuração inicial, login, permissões e proteção', async () => {
  await withServer(async (base, db2) => {
    assert.equal((await req(base, 'GET', '/api/dashboard')).status, 401);
    assert.equal((await req(base, 'POST', '/api/setup', { name: 'Admin', username: 'admin', password: 'curta' })).status, 400);
    const s = await req(base, 'POST', '/api/setup', { name: 'Admin', username: 'admin', password: 'senha12345', escola: 'Escola X' });
    assert.equal(s.status, 200);
    assert.equal((await req(base, 'POST', '/api/setup', { name: 'B', username: 'b', password: 'senha12345' })).status, 409);
    assert.equal((await req(base, 'POST', '/api/login', { username: 'admin', password: 'errada123' })).status, 401);
    const login = await req(base, 'POST', '/api/login', { username: 'admin', password: 'senha12345' });
    const adm = login.cookie;
    const me = await req(base, 'GET', '/api/me', null, adm);
    assert.equal(me.json.usuario.role, 'admin');
    assert.equal(me.json.escola, 'Escola X');
    // CSRF: POST sem JSON é recusado
    const form = await fetch(`${base}/api/turmas`, { method: 'POST', headers: { Cookie: adm, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'name=x' });
    assert.equal(form.status, 415);
    const t = await req(base, 'POST', '/api/turmas', { name: '6º A', grade: '6º ano', shift: 'Manhã', year: 2026 }, adm);
    assert.equal(t.status, 200);
    const al = await req(base, 'POST', '/api/alunos/lote', { class_id: t.json.id, texto: 'Ana Silva\nBeto Souza' }, adm);
    assert.equal(al.json.created.length, 2);
    // usuário de consulta não pode fazer chamada nem cadastrar
    assert.equal((await req(base, 'POST', '/api/usuarios', { name: 'Leitor', username: 'leitor', password: 'senha12345', role: 'consulta' }, adm)).status, 200);
    const leitor = (await req(base, 'POST', '/api/login', { username: 'leitor', password: 'senha12345' })).cookie;
    const roll = await req(base, 'GET', `/api/chamada?classId=${t.json.id}&date=2026-12-04`, null, leitor);
    assert.equal(roll.status, 200);
    const records = roll.json.alunos.map((a) => ({ student_id: a.id, status: 'P' }));
    assert.equal((await req(base, 'POST', '/api/chamada', { class_id: t.json.id, date: '2026-12-04', records }, leitor)).status, 403);
    assert.equal((await req(base, 'POST', '/api/turmas', { name: 'X', shift: 'Manhã', year: 2026 }, leitor)).status, 403);
    assert.equal((await req(base, 'GET', '/api/backup', null, leitor)).status, 403);
    // admin faz a chamada; duplicada retorna 409 com o id
    const c1 = await req(base, 'POST', '/api/chamada', { class_id: t.json.id, date: '2026-12-04', records }, adm);
    assert.equal(c1.status, 200);
    const c2 = await req(base, 'POST', '/api/chamada', { class_id: t.json.id, date: '2026-12-04', records }, adm);
    assert.equal(c2.status, 409);
    assert.equal(c2.json.chamada_id, c1.json.chamada_id);
    // consulta pode usar a IA (somente leitura)
    const ia = await req(base, 'POST', '/api/ia/perguntar', { pergunta: 'Quantas faltas tivemos este mês?' }, leitor);
    assert.equal(ia.status, 200);
    assert.match(ia.json.mensagem.content, /dezembro de 2026/);
    // auditoria registra a consulta
    const aud = await req(base, 'GET', '/api/auditoria?entidade=assistente', null, adm);
    assert.ok(aud.json.total >= 1);
    // senhas não são devolvidas
    const users = await req(base, 'GET', '/api/usuarios', null, adm);
    assert.ok(!JSON.stringify(users.json).includes('scrypt'));
    // logout invalida a sessão
    await req(base, 'POST', '/api/logout', {}, leitor);
    assert.equal((await req(base, 'GET', '/api/me', null, leitor)).status, 401);
    void db2; void auth;
  });
});

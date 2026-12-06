'use strict';
/** Testes das regras de negócio e dos cálculos (banco em memória). */
process.env.HOJE = '2026-03-20';
const test = require('node:test');
const assert = require('node:assert/strict');
const dbm = require('../server/db');
const svc = require('../server/services');
const S = require('../server/stats');
const D = require('../server/dates');
const backup = require('../server/backup');
const reports = require('../server/reports');
const exporter = require('../server/export');

const U = { id: null, username: 'teste' };

function setup() {
  const db = dbm.open(':memory:');
  const t7 = svc.createClass(db, U, { name: '7º A', grade: '7º ano', shift: 'Manhã', year: 2026 });
  const t8 = svc.createClass(db, U, { name: '8º A', grade: '8º ano', shift: 'Tarde', year: 2026 });
  const a = ['Ana Lima', 'Bruno Costa', 'Carla Dias', 'Davi Rocha'].map((n) => svc.createStudent(db, U, { name: n, class_id: t7.id }));
  const b = ['Elisa Melo', 'Fábio Nunes'].map((n) => svc.createStudent(db, U, { name: n, class_id: t8.id }));
  return { db, t7, t8, a, b };
}
const rec = (students, statuses) => students.map((s, i) => ({ student_id: s.id, status: statuses[i] }));

test('datas: semana, mês, períodos', () => {
  assert.equal(D.weekStart('2026-03-20'), '2026-03-16'); // sexta → segunda
  assert.equal(D.weekStart('2026-03-22'), '2026-03-16'); // domingo → segunda anterior
  assert.equal(D.monthEnd('2024-02-10'), '2024-02-29');
  assert.deepEqual(D.resolvePeriod('mes', '2026-02-14'), { from: '2026-02-01', to: '2026-02-28', label: 'fevereiro de 2026' });
  assert.equal(D.isValidDate('2026-02-30'), false);
  assert.equal(D.addMonths('2026-03-31', -1), '2026-02-28');
});

test('chamada: cálculo do resumo, faltas justificadas separadas', () => {
  const { db, t7, a } = setup();
  const s = svc.createRoll(db, U, { class_id: t7.id, date: '2026-03-16', records: rec(a, ['P', 'A', 'J', 'P']) });
  assert.equal(s.matriculados, 4);
  assert.equal(s.presentes, 2);
  assert.equal(s.ausentes, 1);
  assert.equal(s.justificados, 1);
  assert.equal(s.frequencia, 75); // (2 P + 1 J) / 4
  assert.deepEqual(s.listaAusentes, ['Bruno Costa']);
  assert.deepEqual(s.listaJustificados, ['Carla Dias']);
});

test('chamada: impede duplicidade e permite editar sem duplicar', () => {
  const { db, t7, a } = setup();
  const s = svc.createRoll(db, U, { class_id: t7.id, date: '2026-03-16', records: rec(a, ['P', 'P', 'P', 'P']) });
  assert.throws(() => svc.createRoll(db, U, { class_id: t7.id, date: '2026-03-16', records: rec(a, ['P', 'P', 'P', 'P']) }), (e) => e.status === 409 && e.chamada_id === s.chamada_id);
  const up = svc.updateRoll(db, U, s.chamada_id, { records: rec(a, ['P', 'A', 'P', 'P']) });
  assert.equal(up.ausentes, 1);
  assert.equal(up.alteracoes, 1);
  assert.equal(dbm.get(db, 'SELECT COUNT(*) AS n FROM attendance_sessions').n, 1);
  assert.equal(dbm.get(db, 'SELECT COUNT(*) AS n FROM attendance_records').n, 4);
  const hist = dbm.all(db, "SELECT * FROM audit_log WHERE entity = 'chamada' ORDER BY id");
  assert.deepEqual(hist.map((x) => x.action), ['criar', 'editar']);
});

test('chamada: exige todos marcados, bloqueia futuro e dias sem aula', () => {
  const { db, t7, a } = setup();
  assert.throws(() => svc.createRoll(db, U, { class_id: t7.id, date: '2026-03-16', records: [{ student_id: a[0].id, status: null }] }), /Marque todos/);
  assert.throws(() => svc.createRoll(db, U, { class_id: t7.id, date: '2026-03-25', records: rec(a, ['P', 'P', 'P', 'P']) }), /futura/);
  svc.saveEvent(db, U, { start_date: '2026-03-17', end_date: '2026-03-17', type: 'feriado', description: 'Feriado municipal' });
  assert.throws(() => svc.createRoll(db, U, { class_id: t7.id, date: '2026-03-17', records: rec(a, ['P', 'P', 'P', 'P']) }), /feriado/);
});

test('alunos inativos/transferidos não aparecem em novas chamadas; histórico preservado', () => {
  const { db, t7, t8, a } = setup();
  svc.createRoll(db, U, { class_id: t7.id, date: '2026-03-16', records: rec(a, ['P', 'A', 'P', 'P']) });
  svc.updateStudent(db, U, a[3].id, { status: 'inativo' });
  svc.transferStudent(db, U, a[1].id, t8.id);
  const roll = svc.getRoll(db, t7.id, '2026-03-18');
  assert.deepEqual(roll.alunos.map((x) => x.name), ['Ana Lima', 'Carla Dias']);
  const roll8 = svc.getRoll(db, t8.id, '2026-03-18');
  assert.ok(roll8.alunos.some((x) => x.name === 'Bruno Costa'));
  // A chamada antiga ainda mostra todos (para edição) e a falta continua contando na turma antiga
  const old = svc.getRoll(db, t7.id, '2026-03-16');
  assert.equal(old.alunos.length, 4);
  const rows = S.getRecords(db, { from: '2026-03-01', to: '2026-03-31' });
  assert.equal(S.byClass(rows).find((c) => c.class_id === t7.id).A, 1);
  // Registro com chamadas não pode ser excluído (somente arquivado)
  assert.throws(() => svc.deleteStudent(db, U, a[1].id), /arquivar|inativo/);
  assert.throws(() => svc.deleteClass(db, U, t7.id), /arquive/);
});

test('validações de cadastro: duplicidades', () => {
  const { db, t7 } = setup();
  assert.throws(() => svc.createClass(db, U, { name: '7º a', grade: '', shift: 'Manhã', year: 2026 }), (e) => e.status === 409);
  assert.ok(svc.createClass(db, U, { name: '7º A', grade: '', shift: 'Manhã', year: 2027 }));
  assert.throws(() => svc.createStudent(db, U, { name: 'ana lima', class_id: t7.id }), (e) => e.status === 409);
  svc.createStudent(db, U, { name: 'Gil Souza', enrollment: 'M1', class_id: t7.id });
  assert.throws(() => svc.createStudent(db, U, { name: 'Hugo Souza', enrollment: 'M1', class_id: t7.id }), /matrícula/);
  const r = svc.createStudentsBulk(db, U, t7.id, 'Igor Paz\nAna Lima\nJúlia Reis; M2');
  assert.equal(r.created.length, 2);
  assert.equal(r.errors.length, 1);
});

test('estatísticas: médias somente com dias de chamada; dias sem aula fora dos cálculos', () => {
  const { db, t7, t8, a, b } = setup();
  // semana de 16/03: 2 dias com chamada na 7ºA, 1 na 8ºA
  svc.createRoll(db, U, { class_id: t7.id, date: '2026-03-16', records: rec(a, ['A', 'A', 'P', 'P']) });
  svc.createRoll(db, U, { class_id: t7.id, date: '2026-03-18', records: rec(a, ['A', 'P', 'J', 'P']) });
  svc.createRoll(db, U, { class_id: t8.id, date: '2026-03-18', records: rec(b, ['A', 'P']) });
  let rows = S.getRecords(db, { from: '2026-03-01', to: '2026-03-31' });
  const s = S.summarize(rows);
  assert.equal(s.A, 4); assert.equal(s.J, 1); assert.equal(s.P, 5); assert.equal(s.total, 10);
  assert.equal(s.frequencia, 60); // (5+1)/10
  assert.equal(s.diasComChamada, 2);
  const m = S.averages(rows);
  assert.equal(m.dia.escola, 2); // 4 faltas / 2 dias
  assert.equal(m.dia.turma, 1.33); // 4 / 3 pares turma-dia
  assert.equal(m.dia.aluno, 0.4); // 4 / 10 pares aluno-dia
  assert.equal(m.semana.escola, 4);
  const alunos = S.byStudent(rows);
  assert.equal(alunos[0].nome, 'Ana Lima'); // 2 faltas
  assert.equal(alunos[0].A, 2);
  const turmas = S.byClass(rows);
  assert.equal(turmas[0].nome, '7º A');
  // marcar 18/03 como dia sem aula → registros do dia saem dos cálculos
  const ev = svc.saveEvent(db, U, { start_date: '2026-03-18', end_date: '2026-03-18', type: 'sem_aula', description: 'Paralisação' });
  assert.equal(ev.chamadasAfetadas, 2);
  rows = S.getRecords(db, { from: '2026-03-01', to: '2026-03-31' });
  assert.equal(S.summarize(rows).A, 2);
  assert.equal(S.summarize(rows).diasComChamada, 1);
});

test('dashboard: turma e aluno com mais faltas, turmas pendentes', () => {
  const { db, t7, a } = setup();
  svc.createRoll(db, U, { class_id: t7.id, date: '2026-03-19', records: rec(a, ['P', 'A', 'A', 'P']) });
  const d = S.dashboard(db, { from: '2026-03-19', to: '2026-03-19' });
  assert.equal(d.resumo.P, 2); assert.equal(d.resumo.A, 2);
  assert.equal(d.turmaMaisFaltas.nome, '7º A');
  assert.equal(d.turmasSemChamada.length, 1);
  assert.equal(d.turmasSemChamada[0].name, '8º A');
  assert.equal(d.totais.alunosAtivos, 6);
});

test('relatório e exportação PDF/Excel', async () => {
  const { db, t7, a } = setup();
  svc.createRoll(db, U, { class_id: t7.id, date: '2026-03-16', records: rec(a, ['P', 'A', 'J', 'P']) });
  const r = reports.buildReport(db, { period: 'mes', ref: '2026-03-10' });
  assert.equal(r.ocorrencias.length, 2);
  assert.equal(r.chamadas.length, 1);
  const doc = reports.reportToDocument(r, 'Teste');
  const pdf = await exporter.toPDF(doc);
  assert.equal(pdf.subarray(0, 4).toString(), '%PDF');
  const xlsx = await exporter.toXLSX(doc);
  assert.equal(xlsx.subarray(0, 2).toString(), 'PK');
  const ind = reports.buildReport(db, { period: 'ano', ref: '2026-03-10', studentId: a[1].id });
  assert.equal(ind.resumo.A, 1);
  assert.match(ind.titulo, /Bruno Costa/);
});

test('backup: exporta e restaura tudo', () => {
  const { db, t7, a } = setup();
  dbm.run(db, "INSERT INTO users(username, name, password_hash, role) VALUES ('adm','Adm','x','admin')");
  svc.createRoll(db, U, { class_id: t7.id, date: '2026-03-16', records: rec(a, ['P', 'A', 'J', 'P']) });
  const bk = backup.exportJSON(db);
  const db2 = dbm.open(':memory:');
  const counts = backup.importJSON(db2, JSON.parse(JSON.stringify(bk)));
  assert.equal(counts.attendance_records, 4);
  assert.equal(S.summarize(S.getRecords(db2, { from: '2026-01-01', to: '2026-12-31' })).A, 1);
  assert.throws(() => backup.importJSON(db2, { formato: 'x' }), /inválido/);
});

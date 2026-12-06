'use strict';
/** Relatórios de frequência (dados + conversão para documento exportável). */
const { get } = require('./db');
const D = require('./dates');
const S = require('./stats');
const svc = require('./services');

const STATUS_LABEL = { P: 'Presente', A: 'Ausente', J: 'Falta justificada' };
const fmtPct = (v) => (v == null ? '—' : `${String(v).replace('.', ',')}%`);

function buildReport(db, q) {
  const per = D.resolvePeriod(q.period || 'mes', q.ref, q.from, q.to);
  const classId = q.classId ? Number(q.classId) : null;
  const studentId = q.studentId ? Number(q.studentId) : null;
  const filters = { from: per.from, to: per.to, classId, studentId, shift: q.shift || null };
  const rows = S.getRecords(db, filters);
  const turma = classId ? svc.getClass(db, classId) : null;
  const aluno = studentId ? svc.getStudent(db, studentId) : null;

  const parts = [per.label];
  if (turma) parts.push(`turma ${turma.name}`);
  if (aluno) parts.push(`aluno(a) ${aluno.name}`);
  if (q.shift) parts.push(`turno ${q.shift}`);

  const ocorrencias = rows.filter((r) => r.status !== 'P').map((r) => ({
    data: D.fmtBR(r.date), dataISO: r.date, turma: r.class_name, aluno: r.student_name, situacao: STATUS_LABEL[r.status], status: r.status,
  }));
  const presentes = rows.filter((r) => r.status === 'P').map((r) => ({
    data: D.fmtBR(r.date), dataISO: r.date, turma: r.class_name, aluno: r.student_name,
  }));
  let chamadas = svc.listRolls(db, { from: per.from, to: per.to, classId });
  if (q.shift) chamadas = chamadas.filter((c) => c.turno === q.shift);
  if (studentId) {
    const sessions = new Set(rows.map((r) => r.session_id));
    chamadas = chamadas.filter((c) => sessions.has(c.id));
  }
  return {
    titulo: aluno ? `Relatório individual — ${aluno.name}` : turma ? `Relatório de frequência — Turma ${turma.name}` : 'Relatório de frequência escolar',
    descricao: parts.join(' · '),
    periodo: per,
    filtros: { classId, studentId, shift: q.shift || null, period: q.period || 'mes' },
    resumo: S.summarize(rows),
    medias: S.averages(rows),
    porAluno: S.byStudent(rows),
    porTurma: S.byClass(rows),
    porMes: S.timeline(rows, 'mes'),
    ocorrencias,
    presentes,
    chamadas: chamadas.map((c) => ({ ...c, dataBR: D.fmtBR(c.date) })),
    diasSemAula: [...S.nonSchoolDays(db, per.from, per.to).entries()].map(([d, ev]) => ({ data: D.fmtBR(d), tipo: S.TYPE_LABEL[ev.type], descricao: ev.description })),
    aluno: aluno ? { ...aluno, transferencias: svc.studentTransfers(db, aluno.id) } : null,
  };
}

function reportToDocument(r, userName) {
  const res = r.resumo;
  const sections = [
    { type: 'kv', title: 'Resumo do período', items: [
      ['Período', `${D.fmtBR(r.periodo.from)} a ${D.fmtBR(r.periodo.to)}`],
      ['Dias letivos com chamada', res.diasComChamada],
      ['Chamadas registradas', res.chamadas],
      ['Alunos avaliados', res.alunosAvaliados],
      ['Presenças', res.P],
      ['Faltas (não justificadas)', res.A],
      ['Faltas justificadas', res.J],
      ['Frequência (presenças + justificadas)', fmtPct(res.frequencia)],
      ['Índice de faltas não justificadas', fmtPct(res.indiceFaltas)],
      ['Média de faltas por dia letivo (escola)', r.medias.dia.escola ?? '—'],
    ] },
    { type: 'table', title: 'Faltas por aluno', columns: [
      { key: 'nome', label: 'Aluno', width: 4 }, { key: 'turma', label: 'Turma', width: 2 },
      { key: 'P', label: 'Pres.', align: 'right' }, { key: 'A', label: 'Faltas', align: 'right' },
      { key: 'J', label: 'Justif.', align: 'right' }, { key: 'frequencia', label: 'Freq.', align: 'right', format: 'pct', width: 1.2 },
    ], rows: r.porAluno },
    { type: 'table', title: 'Faltas por turma', columns: [
      { key: 'nome', label: 'Turma', width: 3 }, { key: 'turno', label: 'Turno', width: 1.5 },
      { key: 'chamadas', label: 'Chamadas', align: 'right' }, { key: 'P', label: 'Pres.', align: 'right' },
      { key: 'A', label: 'Faltas', align: 'right' }, { key: 'J', label: 'Justif.', align: 'right' },
      { key: 'frequencia', label: 'Freq.', align: 'right', format: 'pct', width: 1.2 },
    ], rows: r.porTurma },
    { type: 'table', title: 'Alunos ausentes (ocorrências)', columns: [
      { key: 'data', label: 'Data', width: 1.5 }, { key: 'turma', label: 'Turma', width: 2 },
      { key: 'aluno', label: 'Aluno', width: 4 }, { key: 'situacao', label: 'Situação', width: 2 },
    ], rows: r.ocorrencias },
  ];
  if (r.periodo.from === r.periodo.to || r.aluno) {
    sections.push({ type: 'table', title: 'Alunos presentes', columns: [
      { key: 'data', label: 'Data', width: 1.5 }, { key: 'turma', label: 'Turma', width: 2 }, { key: 'aluno', label: 'Aluno', width: 5 },
    ], rows: r.presentes });
  }
  sections.push({ type: 'table', title: 'Histórico de chamadas', columns: [
    { key: 'dataBR', label: 'Data', width: 1.5 }, { key: 'turma', label: 'Turma', width: 2 },
    { key: 'total', label: 'Alunos', align: 'right' }, { key: 'P', label: 'Pres.', align: 'right' },
    { key: 'A', label: 'Faltas', align: 'right' }, { key: 'J', label: 'Justif.', align: 'right' },
    { key: 'frequencia', label: 'Freq.', align: 'right', format: 'pct', width: 1.2 },
  ], rows: r.chamadas });
  if (r.diasSemAula.length) {
    sections.push({ type: 'table', title: 'Dias sem aula no período (não entram nos cálculos)', columns: [
      { key: 'data', label: 'Data' }, { key: 'tipo', label: 'Tipo' }, { key: 'descricao', label: 'Descrição', width: 3 },
    ], rows: r.diasSemAula });
  }
  return { title: r.titulo, subtitle: r.descricao, generatedBy: userName, sections };
}

function schoolName(db) {
  const row = get(db, "SELECT value FROM meta WHERE key = 'escola_nome'");
  return row ? row.value : '';
}

module.exports = { buildReport, reportToDocument, schoolName, STATUS_LABEL };

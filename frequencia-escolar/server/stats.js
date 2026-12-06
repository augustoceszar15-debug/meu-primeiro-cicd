'use strict';
/**
 * Motor de estatísticas — todas as contas do sistema saem daqui
 * (dashboard, rankings, estatísticas, relatórios e Assistente IA).
 *
 * Definições (documentadas no README):
 *  - Registro = 1 aluno em 1 chamada (turma + data). Status: P (presente), A (falta), J (falta justificada).
 *  - "Faltas" = somente A (não justificadas). Justificadas ficam em contador separado.
 *  - Frequência (%) = (P + J) / total de registros × 100  → a falta justificada não reduz a frequência.
 *  - Índice de faltas (%) = A / total de registros × 100.
 *  - Só contam chamadas registradas em dias letivos: chamadas em datas marcadas no calendário como
 *    feriado, férias, recesso ou dia sem aula são ignoradas nos cálculos.
 *  - Médias usam apenas períodos que tiveram chamada (ver averages()).
 */
const { all } = require('./db');
const D = require('./dates');

const NON_SCHOOL_TYPES = ['feriado', 'ferias', 'recesso', 'sem_aula'];
const TYPE_LABEL = { feriado: 'Feriado', ferias: 'Férias', recesso: 'Recesso', sem_aula: 'Sem aula', evento: 'Evento' };

const round1 = (n) => Math.round(n * 10) / 10;
const round2 = (n) => Math.round(n * 100) / 100;
const pct = (n, d) => (d > 0 ? round1((n / d) * 100) : null);

/** Mapa data → evento para todos os dias sem aula no intervalo. */
function nonSchoolDays(db, from, to) {
  const evs = all(db,
    `SELECT * FROM calendar_events WHERE type IN (${NON_SCHOOL_TYPES.map(() => '?').join(',')})
     AND start_date <= ? AND end_date >= ? ORDER BY start_date`, ...NON_SCHOOL_TYPES, to, from);
  const map = new Map();
  for (const ev of evs) {
    const ini = ev.start_date < from ? from : ev.start_date;
    const fim = ev.end_date > to ? to : ev.end_date;
    for (const d of D.eachDay(ini, fim)) if (!map.has(d)) map.set(d, ev);
  }
  return map;
}

/**
 * Registros de chamada no intervalo, já sem os dias não letivos.
 * filtros: { from, to, classId, studentId, shift, grade }
 */
function getRecords(db, f) {
  const where = ['se.date BETWEEN ? AND ?'];
  const params = [f.from, f.to];
  if (f.classId) { where.push('se.class_id = ?'); params.push(Number(f.classId)); }
  if (f.classIds && f.classIds.length) { where.push(`se.class_id IN (${f.classIds.map(() => '?').join(',')})`); params.push(...f.classIds.map(Number)); }
  if (f.studentId) { where.push('r.student_id = ?'); params.push(Number(f.studentId)); }
  if (f.shift) { where.push('c.shift = ?'); params.push(f.shift); }
  if (f.grade) { where.push('c.grade = ?'); params.push(f.grade); }
  const rows = all(db, `
    SELECT r.status, r.student_id, st.name AS student_name, st.enrollment, st.status AS student_status,
           se.id AS session_id, se.class_id, se.date, c.name AS class_name, c.shift, c.grade, c.year
      FROM attendance_records r
      JOIN attendance_sessions se ON se.id = r.session_id
      JOIN students st ON st.id = r.student_id
      JOIN classes c ON c.id = se.class_id
     WHERE ${where.join(' AND ')}
     ORDER BY se.date, c.name, st.name`, ...params);
  const off = nonSchoolDays(db, f.from, f.to);
  return off.size ? rows.filter((r) => !off.has(r.date)) : rows;
}

function emptyCounts() { return { P: 0, A: 0, J: 0, total: 0 }; }
function add(c, status) { c[status] += 1; c.total += 1; }
function finish(c) {
  return {
    ...c,
    presencas: c.P, faltas: c.A, justificadas: c.J, registros: c.total,
    frequencia: pct(c.P + c.J, c.total),
    indiceFaltas: pct(c.A, c.total),
    indiceJustificadas: pct(c.J, c.total),
  };
}

/** Resumo geral de um conjunto de registros. */
function summarize(rows) {
  const c = emptyCounts();
  const days = new Set(); const sessions = new Set(); const students = new Set(); const classes = new Set();
  for (const r of rows) {
    add(c, r.status);
    days.add(r.date); sessions.add(r.session_id); students.add(r.student_id); classes.add(r.class_id);
  }
  return { ...finish(c), diasComChamada: days.size, chamadas: sessions.size, alunosAvaliados: students.size, turmasAvaliadas: classes.size };
}

function groupBy(rows, keyFn, initFn) {
  const map = new Map();
  for (const r of rows) {
    const k = keyFn(r);
    let g = map.get(k);
    if (!g) { g = { ...initFn(r), ...emptyCounts(), _days: new Set(), _sessions: new Set() }; map.set(k, g); }
    add(g, r.status); g._days.add(r.date); g._sessions.add(r.session_id);
  }
  return [...map.values()].map(({ _days, _sessions, ...g }) => ({ ...finish(g), diasComChamada: _days.size, chamadas: _sessions.size }));
}

/** Ordenação padrão de ranking: mais faltas primeiro; empate → pior frequência → nome. */
function rankSort(a, b) {
  return (b.A - a.A) || ((a.frequencia ?? 101) - (b.frequencia ?? 101)) || (b.J - a.J) || String(a.nome).localeCompare(String(b.nome), 'pt-BR');
}

function byStudent(rows) {
  // Turma exibida = turma da chamada mais recente do aluno no período.
  const lastClass = new Map();
  for (const r of rows) lastClass.set(r.student_id, r);
  return groupBy(rows, (r) => r.student_id, (r) => ({
    student_id: r.student_id, nome: r.student_name, matricula: r.enrollment || '', situacao: r.student_status,
  })).map((g) => {
    const lr = lastClass.get(g.student_id);
    return { ...g, class_id: lr.class_id, turma: lr.class_name, turno: lr.shift };
  }).sort(rankSort);
}

function byClass(rows) {
  return groupBy(rows, (r) => r.class_id, (r) => ({
    class_id: r.class_id, nome: r.class_name, turno: r.shift, serie: r.grade, ano: r.year,
  })).map((g) => ({ ...g, mediaFaltasPorChamada: g.chamadas ? round2(g.A / g.chamadas) : null })).sort(rankSort);
}

const BUCKETS = {
  dia: (d) => d,
  semana: (d) => D.weekStart(d),
  mes: (d) => d.slice(0, 7),
  ano: (d) => d.slice(0, 4),
};

function bucketLabel(kind, key) {
  if (kind === 'dia') return D.fmtBR(key);
  if (kind === 'semana') return `Semana de ${D.fmtBR(key)}`;
  if (kind === 'mes') return `${D.MESES[Number(key.slice(5, 7)) - 1]}/${key.slice(0, 4)}`;
  return key;
}

/** Série temporal por dia/semana/mês/ano. */
function timeline(rows, kind = 'dia') {
  const fn = BUCKETS[kind] || BUCKETS.dia;
  const map = new Map();
  for (const r of rows) {
    const k = fn(r.date);
    let g = map.get(k);
    if (!g) { g = { chave: k, rotulo: bucketLabel(kind, k), ...emptyCounts(), _days: new Set() }; map.set(k, g); }
    add(g, r.status); g._days.add(r.date);
  }
  return [...map.values()].sort((a, b) => a.chave.localeCompare(b.chave))
    .map(({ _days, ...g }) => ({ ...finish(g), diasComChamada: _days.size }));
}

/**
 * Médias de faltas (somente A), considerando apenas períodos com chamada registrada:
 *  - Escola:  faltas ÷ nº de dias (semanas/meses/anos) com chamada.
 *  - Turma:   faltas ÷ nº de pares (turma, dia/semana/mês/ano) com chamada.
 *  - Aluno:   faltas ÷ nº de pares (aluno, dia/semana/mês/ano) com registro de chamada.
 */
function averages(rows) {
  const out = {};
  const A = rows.reduce((s, r) => s + (r.status === 'A' ? 1 : 0), 0);
  const J = rows.reduce((s, r) => s + (r.status === 'J' ? 1 : 0), 0);
  for (const [kind, fn] of Object.entries(BUCKETS)) {
    const school = new Set(); const cls = new Set(); const stu = new Set();
    for (const r of rows) {
      const b = fn(r.date);
      school.add(b); cls.add(`${r.class_id}|${b}`); stu.add(`${r.student_id}|${b}`);
    }
    out[kind] = {
      periodos: school.size,
      escola: school.size ? round2(A / school.size) : null,
      turma: cls.size ? round2(A / cls.size) : null,
      aluno: stu.size ? round2(A / stu.size) : null,
      justificadasEscola: school.size ? round2(J / school.size) : null,
    };
  }
  return out;
}

function counts(db) {
  const r = all(db, `SELECT
      (SELECT COUNT(*) FROM students WHERE status = 'ativo') AS alunosAtivos,
      (SELECT COUNT(*) FROM students) AS alunosTotal,
      (SELECT COUNT(*) FROM classes WHERE archived = 0) AS turmasAtivas,
      (SELECT COUNT(*) FROM classes) AS turmasTotal`)[0];
  return r;
}

/** Turmas ativas sem chamada em uma data letiva. */
function pendingClasses(db, date) {
  return all(db, `SELECT c.id, c.name, c.shift, c.grade,
      (SELECT COUNT(*) FROM students s WHERE s.class_id = c.id AND s.status = 'ativo') AS alunos
    FROM classes c
    WHERE c.archived = 0
      AND EXISTS (SELECT 1 FROM students s WHERE s.class_id = c.id AND s.status = 'ativo')
      AND NOT EXISTS (SELECT 1 FROM attendance_sessions se WHERE se.class_id = c.id AND se.date = ?)
    ORDER BY c.name`, date);
}

function dashboard(db, { from, to, classId, shift }) {
  const rows = getRecords(db, { from, to, classId, shift });
  const resumo = summarize(rows);
  const alunos = byStudent(rows);
  const turmas = byClass(rows);
  const single = from === to;
  const off = nonSchoolDays(db, from, to);
  const dias = D.diffDays(from, to) + 1;
  const kind = dias > 400 ? 'mes' : dias > 120 ? 'semana' : 'dia';
  return {
    periodo: { from, to },
    totais: counts(db),
    resumo,
    turmaMaisFaltas: turmas.find((t) => t.A > 0) || null,
    alunoMaisFaltas: alunos.find((a) => a.A > 0) || null,
    serie: { tipo: kind, dados: timeline(rows, kind) },
    rankingTurmas: turmas.slice(0, 10),
    rankingAlunos: alunos.filter((a) => a.A > 0).slice(0, 10),
    diaSemAula: single && off.has(from) ? { tipo: off.get(from).type, rotulo: TYPE_LABEL[off.get(from).type], descricao: off.get(from).description } : null,
    turmasSemChamada: single && !off.has(from) ? pendingClasses(db, from) : [],
  };
}

module.exports = {
  NON_SCHOOL_TYPES, TYPE_LABEL, nonSchoolDays, getRecords, summarize, byStudent, byClass, timeline,
  averages, counts, dashboard, pendingClasses, pct, round1, round2, rankSort,
};

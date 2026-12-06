'use strict';
/** Regras de negócio: turmas, alunos, chamadas e calendário. */
const { all, get, run, tx, audit } = require('./db');
const D = require('./dates');
const S = require('./stats');

const SHIFTS = ['Manhã', 'Tarde', 'Noite', 'Integral'];
const STUDENT_STATUS = ['ativo', 'inativo', 'transferido'];
const EVENT_TYPES = ['feriado', 'ferias', 'recesso', 'sem_aula', 'evento'];

class AppError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (msg) => new AppError(400, msg);
const notFound = (msg) => new AppError(404, msg);
const conflict = (msg) => new AppError(409, msg);

const clean = (s, max = 120) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const normalize = (s) => clean(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/* ----------------------------- TURMAS ----------------------------- */

function listClasses(db, { year, includeArchived } = {}) {
  const where = [];
  const params = [];
  if (year) { where.push('c.year = ?'); params.push(Number(year)); }
  if (!includeArchived) where.push('c.archived = 0');
  return all(db, `SELECT c.*,
      (SELECT COUNT(*) FROM students s WHERE s.class_id = c.id AND s.status = 'ativo') AS alunos_ativos,
      (SELECT COUNT(*) FROM students s WHERE s.class_id = c.id) AS alunos_total,
      (SELECT COUNT(*) FROM attendance_sessions se WHERE se.class_id = c.id) AS chamadas
    FROM classes c ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY c.year DESC, c.grade, c.name`, ...params);
}

function getClass(db, id) {
  const c = get(db, 'SELECT * FROM classes WHERE id = ?', Number(id));
  if (!c) throw notFound('Turma não encontrada.');
  return c;
}

function validateClass(input) {
  const name = clean(input.name, 60);
  const grade = clean(input.grade, 40);
  const shift = clean(input.shift, 20);
  const year = Number(input.year);
  if (!name) throw bad('Informe o nome ou número da turma.');
  if (!SHIFTS.includes(shift)) throw bad(`Turno inválido. Use: ${SHIFTS.join(', ')}.`);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw bad('Ano letivo inválido.');
  return { name, grade, shift, year };
}

function createClass(db, user, input) {
  const c = validateClass(input);
  if (get(db, 'SELECT id FROM classes WHERE lower(name) = lower(?) AND year = ?', c.name, c.year)) {
    throw conflict(`Já existe uma turma "${c.name}" no ano letivo ${c.year}.`);
  }
  const r = run(db, 'INSERT INTO classes(name, grade, shift, year) VALUES (?,?,?,?)', c.name, c.grade, c.shift, c.year);
  audit(db, user, 'criar', 'turma', r.lastInsertRowid, c);
  return getClass(db, r.lastInsertRowid);
}

function updateClass(db, user, id, input) {
  const old = getClass(db, id);
  const c = validateClass({ ...old, ...input });
  const dup = get(db, 'SELECT id FROM classes WHERE lower(name) = lower(?) AND year = ? AND id <> ?', c.name, c.year, old.id);
  if (dup) throw conflict(`Já existe uma turma "${c.name}" no ano letivo ${c.year}.`);
  const archived = input.archived === undefined ? old.archived : (input.archived ? 1 : 0);
  run(db, "UPDATE classes SET name=?, grade=?, shift=?, year=?, archived=?, updated_at=datetime('now') WHERE id=?",
    c.name, c.grade, c.shift, c.year, archived, old.id);
  audit(db, user, 'editar', 'turma', old.id, { antes: old, depois: { ...c, archived } });
  return getClass(db, old.id);
}

function deleteClass(db, user, id) {
  const c = getClass(db, id);
  const n = get(db, 'SELECT COUNT(*) AS n FROM attendance_sessions WHERE class_id = ?', c.id).n;
  if (n > 0) throw conflict(`A turma possui ${n} chamada(s) registrada(s). Para preservar o histórico, arquive-a em vez de excluir.`);
  const s = get(db, 'SELECT COUNT(*) AS n FROM students WHERE class_id = ?', c.id).n;
  if (s > 0) throw conflict(`A turma possui ${s} aluno(s) vinculados. Transfira ou exclua os alunos antes.`);
  tx(db, () => {
    run(db, 'DELETE FROM student_transfers WHERE from_class_id = ? OR to_class_id = ?', c.id, c.id);
    run(db, 'DELETE FROM classes WHERE id = ?', c.id);
    audit(db, user, 'excluir', 'turma', c.id, c);
  });
}

/* ----------------------------- ALUNOS ----------------------------- */

function listStudents(db, { classId, status, q } = {}) {
  const where = [];
  const params = [];
  if (classId) { where.push('s.class_id = ?'); params.push(Number(classId)); }
  if (status && status !== 'todos') { where.push('s.status = ?'); params.push(status); }
  let rows = all(db, `SELECT s.*, c.name AS class_name, c.shift, c.grade, c.year
    FROM students s LEFT JOIN classes c ON c.id = s.class_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY s.name`, ...params);
  if (q) {
    const nq = normalize(q);
    rows = rows.filter((r) => normalize(r.name).includes(nq) || normalize(r.enrollment || '').includes(nq));
  }
  return rows;
}

function getStudent(db, id) {
  const s = get(db, `SELECT s.*, c.name AS class_name FROM students s LEFT JOIN classes c ON c.id = s.class_id WHERE s.id = ?`, Number(id));
  if (!s) throw notFound('Aluno não encontrado.');
  return s;
}

function validateStudent(db, input, currentId) {
  const name = clean(input.name, 120);
  const enrollment = clean(input.enrollment, 40) || null;
  const status = input.status ? clean(input.status, 20) : 'ativo';
  const classId = Number(input.class_id);
  if (name.length < 3) throw bad('Informe o nome completo do aluno.');
  if (!STUDENT_STATUS.includes(status)) throw bad('Situação da matrícula inválida.');
  const cls = get(db, 'SELECT * FROM classes WHERE id = ?', classId);
  if (!cls) throw bad('Selecione uma turma válida.');
  if (cls.archived && status === 'ativo') throw bad('A turma selecionada está arquivada.');
  if (enrollment) {
    const dup = get(db, 'SELECT id, name FROM students WHERE enrollment = ? AND id <> ?', enrollment, currentId || 0);
    if (dup) throw conflict(`A matrícula ${enrollment} já pertence a ${dup.name}.`);
  }
  const dupName = get(db, `SELECT id FROM students WHERE class_id = ? AND lower(name) = lower(?) AND id <> ?`, classId, name, currentId || 0);
  if (dupName) throw conflict(`Já existe um(a) aluno(a) chamado(a) "${name}" nesta turma.`);
  return { name, enrollment, status, class_id: classId };
}

function createStudent(db, user, input) {
  const s = validateStudent(db, input);
  const r = run(db, 'INSERT INTO students(name, enrollment, class_id, status) VALUES (?,?,?,?)', s.name, s.enrollment, s.class_id, s.status);
  audit(db, user, 'criar', 'aluno', r.lastInsertRowid, s);
  return getStudent(db, r.lastInsertRowid);
}

/** Cadastro em lote: um nome por linha (opcional "Nome; matrícula"). */
function createStudentsBulk(db, user, classId, text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) throw bad('Cole pelo menos um nome (um por linha).');
  if (lines.length > 500) throw bad('Máximo de 500 alunos por vez.');
  const created = []; const errors = [];
  tx(db, () => {
    for (const line of lines) {
      const [name, enrollment] = line.split(/[;\t]/).map((p) => p && p.trim());
      try {
        const s = validateStudent(db, { name, enrollment, class_id: classId });
        const r = run(db, 'INSERT INTO students(name, enrollment, class_id, status) VALUES (?,?,?,?)', s.name, s.enrollment, s.class_id, 'ativo');
        created.push({ id: Number(r.lastInsertRowid), name: s.name });
      } catch (e) {
        if (!(e instanceof AppError)) throw e;
        errors.push(`${line}: ${e.message}`);
      }
    }
    if (created.length) audit(db, user, 'criar_lote', 'aluno', null, { turma: Number(classId), quantidade: created.length });
  });
  return { created, errors };
}

function updateStudent(db, user, id, input) {
  const old = getStudent(db, id);
  const s = validateStudent(db, { ...old, ...input }, old.id);
  if (s.class_id !== old.class_id) throw bad('Para mudar de turma, use a função "Transferir".');
  run(db, "UPDATE students SET name=?, enrollment=?, status=?, updated_at=datetime('now') WHERE id=?", s.name, s.enrollment, s.status, old.id);
  audit(db, user, 'editar', 'aluno', old.id, { antes: { name: old.name, enrollment: old.enrollment, status: old.status }, depois: s });
  return getStudent(db, old.id);
}

function transferStudent(db, user, id, toClassId) {
  const st = getStudent(db, id);
  const to = getClass(db, toClassId);
  if (to.archived) throw bad('A turma de destino está arquivada.');
  if (to.id === st.class_id) throw bad('O aluno já pertence a essa turma.');
  const dupName = get(db, 'SELECT id FROM students WHERE class_id = ? AND lower(name) = lower(?)', to.id, st.name);
  if (dupName) throw conflict(`Já existe um(a) aluno(a) chamado(a) "${st.name}" na turma de destino.`);
  tx(db, () => {
    run(db, "UPDATE students SET class_id = ?, status = 'ativo', updated_at = datetime('now') WHERE id = ?", to.id, st.id);
    run(db, 'INSERT INTO student_transfers(student_id, from_class_id, to_class_id, date, user_id) VALUES (?,?,?,?,?)',
      st.id, st.class_id, to.id, D.today(), user ? user.id : null);
    audit(db, user, 'transferir', 'aluno', st.id, { de: st.class_name, para: to.name });
  });
  return getStudent(db, st.id);
}

function deleteStudent(db, user, id) {
  const st = getStudent(db, id);
  const n = get(db, 'SELECT COUNT(*) AS n FROM attendance_records WHERE student_id = ?', st.id).n;
  if (n > 0) throw conflict(`O aluno possui ${n} registro(s) de chamada. Para preservar o histórico, altere a situação para "inativo" (arquivar).`);
  tx(db, () => {
    run(db, 'DELETE FROM student_transfers WHERE student_id = ?', st.id);
    run(db, 'DELETE FROM students WHERE id = ?', st.id);
    audit(db, user, 'excluir', 'aluno', st.id, { name: st.name, turma: st.class_name });
  });
}

function studentTransfers(db, id) {
  return all(db, `SELECT t.date, cf.name AS de, ct.name AS para FROM student_transfers t
    LEFT JOIN classes cf ON cf.id = t.from_class_id LEFT JOIN classes ct ON ct.id = t.to_class_id
    WHERE t.student_id = ? ORDER BY t.id DESC`, Number(id));
}

/* ----------------------------- CHAMADAS ----------------------------- */

function dayInfo(db, date) {
  const off = S.nonSchoolDays(db, date, date).get(date);
  const sy = get(db, 'SELECT * FROM school_years WHERE year = ?', Number(date.slice(0, 4)));
  const wd = D.weekday(date);
  return {
    date,
    diaSemana: D.DIAS_SEMANA[wd],
    fimDeSemana: wd === 0 || wd === 6,
    semAula: off ? { tipo: off.type, rotulo: S.TYPE_LABEL[off.type], descricao: off.description } : null,
    foraDoAnoLetivo: !!(sy && ((sy.start_date && date < sy.start_date) || (sy.end_date && date > sy.end_date))),
    futuro: date > D.today(),
  };
}

/** Lista de chamada: chamada existente (para edição) ou alunos ativos da turma (nova chamada). */
function getRoll(db, classId, date) {
  if (!D.isValidDate(date)) throw bad('Data inválida.');
  const cls = getClass(db, classId);
  const session = get(db, `SELECT se.*, uc.name AS criado_por, uu.name AS alterado_por FROM attendance_sessions se
    LEFT JOIN users uc ON uc.id = se.created_by LEFT JOIN users uu ON uu.id = se.updated_by
    WHERE se.class_id = ? AND se.date = ?`, cls.id, date);
  const active = all(db, "SELECT id, name, enrollment, status FROM students WHERE class_id = ? AND status = 'ativo' ORDER BY name", cls.id);
  let students;
  if (session) {
    const recs = all(db, `SELECT r.student_id AS id, st.name, st.enrollment, st.status, r.status AS presenca, r.note
      FROM attendance_records r JOIN students st ON st.id = r.student_id WHERE r.session_id = ? ORDER BY st.name`, session.id);
    const inSession = new Set(recs.map((r) => r.id));
    students = [...recs, ...active.filter((s) => !inSession.has(s.id)).map((s) => ({ ...s, presenca: null, note: '', novo: true }))]
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  } else {
    students = active.map((s) => ({ ...s, presenca: null, note: '' }));
  }
  return { turma: cls, data: date, dia: dayInfo(db, date), chamada: session || null, alunos: students };
}

function rollSummary(db, sessionId) {
  const se = get(db, 'SELECT * FROM attendance_sessions WHERE id = ?', sessionId);
  const recs = all(db, `SELECT r.status, r.student_id, st.name FROM attendance_records r JOIN students st ON st.id = r.student_id
    WHERE r.session_id = ? ORDER BY st.name`, sessionId);
  const c = { P: 0, A: 0, J: 0 };
  for (const r of recs) c[r.status] += 1;
  const total = recs.length;
  const matriculados = get(db, "SELECT COUNT(*) AS n FROM students WHERE class_id = ? AND status = 'ativo'", se.class_id).n;
  return {
    chamada_id: se.id, data: se.date, class_id: se.class_id,
    matriculados, registrados: total, presentes: c.P, ausentes: c.A, justificados: c.J,
    frequencia: S.pct(c.P + c.J, total), presencaEfetiva: S.pct(c.P, total),
    listaAusentes: recs.filter((r) => r.status === 'A').map((r) => r.name),
    listaJustificados: recs.filter((r) => r.status === 'J').map((r) => r.name),
  };
}

function validateRecords(db, cls, records, existingIds) {
  if (!Array.isArray(records) || !records.length) throw bad('A chamada não possui alunos.');
  const active = new Set(all(db, "SELECT id FROM students WHERE class_id = ? AND status = 'ativo'", cls.id).map((r) => r.id));
  const seen = new Set();
  const out = [];
  for (const r of records) {
    const sid = Number(r.student_id);
    if (seen.has(sid)) throw bad('Aluno repetido na chamada.');
    seen.add(sid);
    if (!active.has(sid) && !(existingIds && existingIds.has(sid))) throw bad('A chamada contém aluno que não pertence à turma ou está inativo.');
    if (!['P', 'A', 'J'].includes(r.status)) throw bad('Marque todos os alunos como Presente, Ausente ou Justificado antes de salvar.');
    out.push({ student_id: sid, status: r.status, note: clean(r.note, 200) });
  }
  return out;
}

function assertSchoolDay(db, date) {
  if (!D.isValidDate(date)) throw bad('Data inválida.');
  const info = dayInfo(db, date);
  if (info.futuro) throw bad('Não é possível registrar chamada em data futura.');
  if (info.semAula) throw bad(`Não é possível registrar chamada: ${D.fmtBR(date)} está marcado no calendário como ${info.semAula.rotulo.toLowerCase()}${info.semAula.descricao ? ` (${info.semAula.descricao})` : ''}.`);
  return info;
}

function createRoll(db, user, { class_id, date, records, notes }) {
  const cls = getClass(db, class_id);
  if (cls.archived) throw bad('Turma arquivada não recebe novas chamadas.');
  assertSchoolDay(db, date);
  const exists = get(db, 'SELECT id FROM attendance_sessions WHERE class_id = ? AND date = ?', cls.id, date);
  if (exists) {
    const e = conflict(`Já existe chamada da turma ${cls.name} em ${D.fmtBR(date)}. Abra-a para editar.`);
    e.chamada_id = exists.id;
    throw e;
  }
  const recs = validateRecords(db, cls, records);
  const id = tx(db, () => {
    const r = run(db, 'INSERT INTO attendance_sessions(class_id, date, notes, created_by, updated_by) VALUES (?,?,?,?,?)',
      cls.id, date, clean(notes, 500), user ? user.id : null, user ? user.id : null);
    const sid = Number(r.lastInsertRowid);
    const ins = db.prepare('INSERT INTO attendance_records(session_id, student_id, status, note) VALUES (?,?,?,?)');
    for (const x of recs) ins.run(sid, x.student_id, x.status, x.note);
    const sm = { P: 0, A: 0, J: 0 };
    recs.forEach((x) => { sm[x.status] += 1; });
    audit(db, user, 'criar', 'chamada', sid, { turma: cls.name, data: date, ...sm });
    return sid;
  });
  return rollSummary(db, id);
}

function updateRoll(db, user, sessionId, { records, notes }) {
  const se = get(db, 'SELECT * FROM attendance_sessions WHERE id = ?', Number(sessionId));
  if (!se) throw notFound('Chamada não encontrada.');
  const cls = getClass(db, se.class_id);
  const off = S.nonSchoolDays(db, se.date, se.date).get(se.date);
  if (off) throw bad(`Esta data está marcada como ${S.TYPE_LABEL[off.type].toLowerCase()} no calendário; a chamada fica fora das estatísticas e não pode ser editada.`);
  const old = all(db, 'SELECT student_id, status, note FROM attendance_records WHERE session_id = ?', se.id);
  const oldMap = new Map(old.map((r) => [r.student_id, r]));
  const recs = validateRecords(db, cls, records, new Set(oldMap.keys()));
  const changes = [];
  tx(db, () => {
    const up = db.prepare(`INSERT INTO attendance_records(session_id, student_id, status, note) VALUES (?,?,?,?)
      ON CONFLICT(session_id, student_id) DO UPDATE SET status = excluded.status, note = excluded.note`);
    for (const x of recs) {
      const o = oldMap.get(x.student_id);
      if (!o || o.status !== x.status || o.note !== x.note) {
        up.run(se.id, x.student_id, x.status, x.note);
        changes.push({ aluno: x.student_id, de: o ? o.status : null, para: x.status });
      }
    }
    const newNotes = notes === undefined ? se.notes : clean(notes, 500);
    if (changes.length || newNotes !== se.notes) {
      run(db, "UPDATE attendance_sessions SET notes = ?, updated_by = ?, updated_at = datetime('now') WHERE id = ?", newNotes, user ? user.id : null, se.id);
      audit(db, user, 'editar', 'chamada', se.id, { turma: cls.name, data: se.date, alteracoes: changes });
    }
  });
  return { ...rollSummary(db, se.id), alteracoes: changes.length };
}

function deleteRoll(db, user, sessionId) {
  const se = get(db, 'SELECT se.*, c.name AS turma FROM attendance_sessions se JOIN classes c ON c.id = se.class_id WHERE se.id = ?', Number(sessionId));
  if (!se) throw notFound('Chamada não encontrada.');
  const recs = all(db, 'SELECT student_id, status, note FROM attendance_records WHERE session_id = ?', se.id);
  tx(db, () => {
    run(db, 'DELETE FROM attendance_sessions WHERE id = ?', se.id);
    // O registro completo fica no histórico de alterações (permite reconstrução manual).
    audit(db, user, 'excluir', 'chamada', se.id, { turma: se.turma, class_id: se.class_id, data: se.date, registros: recs });
  });
}

/** Chamadas de uma data (ou intervalo), com contagens. */
function listRolls(db, { from, to, classId }) {
  const where = ['se.date BETWEEN ? AND ?'];
  const params = [from, to];
  if (classId) { where.push('se.class_id = ?'); params.push(Number(classId)); }
  const rows = all(db, `SELECT se.id, se.date, se.class_id, c.name AS turma, c.shift AS turno, c.grade AS serie, se.updated_at,
      COALESCE(SUM(r.status = 'P'), 0) AS P, COALESCE(SUM(r.status = 'A'), 0) AS A, COALESCE(SUM(r.status = 'J'), 0) AS J, COUNT(r.student_id) AS total
    FROM attendance_sessions se JOIN classes c ON c.id = se.class_id
    LEFT JOIN attendance_records r ON r.session_id = se.id
    WHERE ${where.join(' AND ')} GROUP BY se.id ORDER BY se.date DESC, c.name`, ...params);
  const off = S.nonSchoolDays(db, from, to);
  return rows.map((r) => ({ ...r, frequencia: S.pct(r.P + r.J, r.total), desconsiderada: off.has(r.date) }));
}

/* ----------------------------- CALENDÁRIO ----------------------------- */

function listEvents(db, from, to) {
  return all(db, 'SELECT * FROM calendar_events WHERE start_date <= ? AND end_date >= ? ORDER BY start_date', to, from);
}

function saveEvent(db, user, input, id) {
  const start = clean(input.start_date, 10);
  const end = clean(input.end_date || input.start_date, 10);
  const type = clean(input.type, 20);
  const description = clean(input.description, 200);
  if (!D.isValidDate(start) || !D.isValidDate(end)) throw bad('Datas inválidas.');
  if (end < start) throw bad('A data final deve ser igual ou posterior à inicial.');
  if (D.diffDays(start, end) > 366) throw bad('O período não pode exceder um ano.');
  if (!EVENT_TYPES.includes(type)) throw bad('Tipo de data inválido.');
  if (id) {
    const old = get(db, 'SELECT * FROM calendar_events WHERE id = ?', Number(id));
    if (!old) throw notFound('Evento não encontrado.');
    run(db, 'UPDATE calendar_events SET start_date=?, end_date=?, type=?, description=? WHERE id=?', start, end, type, description, old.id);
    audit(db, user, 'editar', 'calendario', old.id, { antes: old, depois: { start, end, type, description } });
    return get(db, 'SELECT * FROM calendar_events WHERE id = ?', old.id);
  }
  const r = run(db, 'INSERT INTO calendar_events(start_date, end_date, type, description) VALUES (?,?,?,?)', start, end, type, description);
  audit(db, user, 'criar', 'calendario', r.lastInsertRowid, { start, end, type, description });
  const affected = listRolls(db, { from: start, to: end }).length;
  return { ...get(db, 'SELECT * FROM calendar_events WHERE id = ?', r.lastInsertRowid), chamadasAfetadas: S.NON_SCHOOL_TYPES.includes(type) ? affected : 0 };
}

function deleteEvent(db, user, id) {
  const old = get(db, 'SELECT * FROM calendar_events WHERE id = ?', Number(id));
  if (!old) throw notFound('Evento não encontrado.');
  run(db, 'DELETE FROM calendar_events WHERE id = ?', old.id);
  audit(db, user, 'excluir', 'calendario', old.id, old);
}

function getSchoolYear(db, year) {
  return get(db, 'SELECT * FROM school_years WHERE year = ?', Number(year)) || { year: Number(year), start_date: null, end_date: null };
}

function setSchoolYear(db, user, year, { start_date, end_date }) {
  year = Number(year);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw bad('Ano inválido.');
  const s = start_date || null; const e = end_date || null;
  if ((s && !D.isValidDate(s)) || (e && !D.isValidDate(e))) throw bad('Datas inválidas.');
  if (s && e && e < s) throw bad('O encerramento deve ser posterior ao início do ano letivo.');
  run(db, 'INSERT INTO school_years(year, start_date, end_date) VALUES (?,?,?) ON CONFLICT(year) DO UPDATE SET start_date=excluded.start_date, end_date=excluded.end_date', year, s, e);
  audit(db, user, 'definir', 'ano_letivo', year, { inicio: s, fim: e });
  return getSchoolYear(db, year);
}

/** Dados do calendário de um ano: eventos, dias com chamada e resumo diário. */
function calendarYear(db, year) {
  const from = `${year}-01-01`; const to = `${year}-12-31`;
  const days = all(db, `SELECT se.date, COUNT(DISTINCT se.id) AS chamadas,
      COALESCE(SUM(r.status = 'A'), 0) AS A, COALESCE(SUM(r.status = 'J'), 0) AS J, COALESCE(SUM(r.status = 'P'), 0) AS P
    FROM attendance_sessions se LEFT JOIN attendance_records r ON r.session_id = se.id
    WHERE se.date BETWEEN ? AND ? GROUP BY se.date`, from, to);
  return { ano: Number(year), anoLetivo: getSchoolYear(db, year), eventos: listEvents(db, from, to), dias: days, hoje: D.today() };
}

module.exports = {
  AppError, SHIFTS, STUDENT_STATUS, EVENT_TYPES, normalize, clean,
  listClasses, getClass, createClass, updateClass, deleteClass,
  listStudents, getStudent, createStudent, createStudentsBulk, updateStudent, transferStudent, deleteStudent, studentTransfers,
  dayInfo, getRoll, rollSummary, createRoll, updateRoll, deleteRoll, listRolls,
  listEvents, saveEvent, deleteEvent, getSchoolYear, setSchoolYear, calendarYear,
};

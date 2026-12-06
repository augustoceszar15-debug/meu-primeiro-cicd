'use strict';
/**
 * Camada intermediária entre a IA e o banco de dados.
 * - Somente LEITURA: nenhuma ferramenta altera, exclui ou cria registros escolares.
 * - Todos os argumentos são validados antes da consulta.
 * - Nomes de alunos podem ser pseudonimizados (Aluno#ID) no que é enviado ao provedor de IA;
 *   os blocos de exibição (tabelas/gráficos) ficam no servidor/navegador com os nomes reais.
 */
const { all, get } = require('../db');
const D = require('../dates');
const S = require('../stats');
const svc = require('../services');

class ToolError extends Error {}
const MAX_SPAN_DAYS = 366 * 5;

/* ------------------------------ validação ------------------------------ */

function vPeriod(a) {
  const from = a.data_inicio; const to = a.data_fim;
  if (!D.isValidDate(from) || !D.isValidDate(to)) throw new ToolError('data_inicio e data_fim devem estar no formato AAAA-MM-DD.');
  if (from > to) throw new ToolError('data_inicio não pode ser posterior a data_fim.');
  if (D.diffDays(from, to) > MAX_SPAN_DAYS) throw new ToolError('Período máximo de consulta: 5 anos.');
  return { from, to };
}
function vInt(v, name, { optional = true, min = 1, max = 1e9 } = {}) {
  if (v === undefined || v === null || v === '') { if (optional) return null; throw new ToolError(`${name} é obrigatório.`); }
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new ToolError(`${name} inválido.`);
  return n;
}
function vClass(db, id) {
  const n = vInt(id, 'turma_id');
  if (n && !get(db, 'SELECT id FROM classes WHERE id = ?', n)) throw new ToolError(`Turma ${n} não existe. Use listar_turmas.`);
  return n;
}
function vStudent(db, id) {
  const n = vInt(id, 'aluno_id');
  if (n && !get(db, 'SELECT id FROM students WHERE id = ?', n)) throw new ToolError(`Aluno ${n} não existe. Use buscar_aluno.`);
  return n;
}
function vShift(s) {
  if (!s) return null;
  if (!svc.SHIFTS.includes(s)) throw new ToolError(`turno deve ser um de: ${svc.SHIFTS.join(', ')}.`);
  return s;
}

/* ------------------------------ helpers ------------------------------ */

const br = (n) => String(n).replace('.', ',');
const periodLabel = (from, to) => (from === to ? D.fmtBR(from) : `${D.fmtBR(from)} a ${D.fmtBR(to)}`);
const nm = (ctx, id, name) => (ctx.pseudo ? `Aluno#${id}` : name);

function compactSummary(s) {
  return {
    registros: s.total, presencas: s.P, faltas_nao_justificadas: s.A, faltas_justificadas: s.J,
    frequencia_pct: s.frequencia, indice_faltas_pct: s.indiceFaltas,
    dias_letivos_com_chamada: s.diasComChamada, chamadas: s.chamadas,
    alunos_avaliados: s.alunosAvaliados, turmas_avaliadas: s.turmasAvaliadas,
  };
}

function studentRow(ctx, a) {
  return { aluno_id: a.student_id, aluno: nm(ctx, a.student_id, a.nome), turma: a.turma, faltas: a.A, justificadas: a.J, presencas: a.P, registros: a.total, frequencia_pct: a.frequencia };
}
function classRow(c) {
  return { turma_id: c.class_id, turma: c.nome, turno: c.turno, serie: c.serie, chamadas: c.chamadas, faltas: c.A, justificadas: c.J, presencas: c.P, frequencia_pct: c.frequencia, media_faltas_por_chamada: c.mediaFaltasPorChamada };
}

const COLS_ALUNOS = [
  { key: 'nome', label: 'Aluno' }, { key: 'turma', label: 'Turma' }, { key: 'A', label: 'Faltas', align: 'right' },
  { key: 'J', label: 'Justificadas', align: 'right' }, { key: 'P', label: 'Presenças', align: 'right' },
  { key: 'frequencia', label: 'Frequência', align: 'right', format: 'pct' },
];
const COLS_TURMAS = [
  { key: 'nome', label: 'Turma' }, { key: 'turno', label: 'Turno' }, { key: 'chamadas', label: 'Chamadas', align: 'right' },
  { key: 'A', label: 'Faltas', align: 'right' }, { key: 'J', label: 'Justificadas', align: 'right' },
  { key: 'frequencia', label: 'Frequência', align: 'right', format: 'pct' },
];

function noData(from, to, extra = '') {
  return { sem_dados: true, periodo: periodLabel(from, to), mensagem: `Não há chamadas registradas em dias letivos no período ${periodLabel(from, to)}${extra}.` };
}

/** Maior sequência de faltas (A) consecutivas por aluno, na ordem das chamadas. */
function streaks(rows) {
  const cur = new Map(); const best = new Map();
  for (const r of rows) {
    const k = r.student_id;
    if (r.status === 'A') {
      const v = (cur.get(k) || 0) + 1; cur.set(k, v);
      if (v > (best.get(k) || 0)) best.set(k, v);
    } else if (r.status === 'P') cur.set(k, 0);
  }
  return best;
}

/** Concentração de faltas em um mesmo dia da semana. */
function weekdayPattern(rows) {
  const map = new Map();
  for (const r of rows) {
    if (r.status !== 'A') continue;
    let m = map.get(r.student_id);
    if (!m) { m = { total: 0, wd: [0, 0, 0, 0, 0, 0, 0] }; map.set(r.student_id, m); }
    m.total += 1; m.wd[D.weekday(r.date)] += 1;
  }
  const out = new Map();
  for (const [k, m] of map) {
    const max = Math.max(...m.wd);
    const i = m.wd.indexOf(max);
    if (max >= 3 && max / m.total >= 0.5) out.set(k, { dia: D.DIAS_SEMANA[i], faltas: max, de: m.total });
  }
  return out;
}

/** Tendência do índice de faltas: regressão linear sobre a série (mensal ou semanal). */
function trend(rows) {
  let kind = 'mes';
  let serie = S.timeline(rows, 'mes');
  if (serie.length < 3) { kind = 'semana'; serie = S.timeline(rows, 'semana'); }
  if (serie.length < 3) return { suficiente: false, agrupamento: kind, pontos: serie.length };
  const ys = serie.map((s) => s.indiceFaltas || 0);
  const n = ys.length; const xm = (n - 1) / 2; const ym = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0; let den = 0;
  ys.forEach((y, x) => { num += (x - xm) * (y - ym); den += (x - xm) ** 2; });
  const slope = den ? num / den : 0;
  const delta = S.round1(slope * (n - 1));
  const direcao = Math.abs(delta) < 1 ? 'estável' : delta > 0 ? 'aumento das faltas' : 'redução das faltas';
  return {
    suficiente: true, agrupamento: kind, pontos: n, direcao,
    variacao_pp_no_periodo: delta,
    inicio: { periodo: serie[0].rotulo, indice_faltas_pct: serie[0].indiceFaltas },
    fim: { periodo: serie[n - 1].rotulo, indice_faltas_pct: serie[n - 1].indiceFaltas },
    serie: serie.map((s) => ({ periodo: s.rotulo, faltas: s.A, indice_faltas_pct: s.indiceFaltas, frequencia_pct: s.frequencia })),
  };
}

function lineChart(title, serie) {
  return {
    type: 'chart', chart: 'line', title, labels: serie.map((s) => s.rotulo),
    series: [{ label: 'Faltas', data: serie.map((s) => s.A) }, { label: 'Justificadas', data: serie.map((s) => s.J) }],
  };
}
function barChart(title, labels, data, label = 'Faltas') {
  return { type: 'chart', chart: 'bar', title, labels, series: [{ label, data }] };
}

/* ------------------------------ ferramentas ------------------------------ */

const P_PERIOD = {
  data_inicio: { type: 'string', description: 'Data inicial AAAA-MM-DD' },
  data_fim: { type: 'string', description: 'Data final AAAA-MM-DD (inclusive)' },
};

const TOOLS = {
  listar_turmas: {
    description: 'Lista as turmas cadastradas com id, nome, série, turno, ano letivo e quantidade de alunos ativos.',
    parameters: { type: 'object', properties: { ano: { type: 'integer', description: 'Ano letivo (opcional)' }, incluir_arquivadas: { type: 'boolean' } } },
    run(db, a) {
      const ano = vInt(a.ano, 'ano', { min: 2000, max: 2100 });
      const rows = svc.listClasses(db, { year: ano, includeArchived: !!a.incluir_arquivadas });
      const data = rows.map((c) => ({ turma_id: c.id, turma: c.name, serie: c.grade, turno: c.shift, ano: c.year, alunos_ativos: c.alunos_ativos, chamadas: c.chamadas, arquivada: !!c.archived }));
      return {
        data: { total_turmas: data.length, total_alunos_ativos: data.reduce((s, c) => s + c.alunos_ativos, 0), turmas: data },
        blocks: [{ type: 'table', title: 'Turmas cadastradas', columns: [
          { key: 'turma', label: 'Turma' }, { key: 'serie', label: 'Série' }, { key: 'turno', label: 'Turno' },
          { key: 'ano', label: 'Ano' }, { key: 'alunos_ativos', label: 'Alunos ativos', align: 'right' }], rows: data }],
        refs: {},
      };
    },
  },

  buscar_aluno: {
    description: 'Procura alunos pelo nome (ou parte do nome). Retorna aluno_id, turma e situação. Use antes de consultar dados de um aluno específico.',
    parameters: { type: 'object', properties: { nome: { type: 'string' } }, required: ['nome'] },
    run(db, a, ctx) {
      const q = svc.clean(a.nome, 80);
      if (q.length < 2) throw new ToolError('Informe pelo menos 2 letras do nome.');
      let rows = svc.listStudents(db, { q, status: 'todos' });
      if (!rows.length) {
        const parts = svc.normalize(q).split(' ').filter((p) => p.length >= 3);
        rows = svc.listStudents(db, { status: 'todos' }).filter((s) => parts.length && parts.every((p) => svc.normalize(s.name).includes(p)));
      }
      rows = rows.slice(0, 15);
      return {
        data: { encontrados: rows.length, alunos: rows.map((s) => ({ aluno_id: s.id, aluno: nm(ctx, s.id, s.name), turma_id: s.class_id, turma: s.class_name, situacao: s.status })) },
        blocks: [], refs: rows.length === 1 ? { studentId: rows[0].id, classId: rows[0].class_id } : {},
      };
    },
  },

  resumo_frequencia: {
    description: 'Resumo de frequência num período (opcionalmente de uma turma, turno ou aluno): presenças, faltas não justificadas, justificadas, frequência %, turma e alunos com mais faltas.',
    parameters: { type: 'object', properties: { ...P_PERIOD, turma_id: { type: 'integer' }, aluno_id: { type: 'integer' }, turno: { type: 'string', enum: svc.SHIFTS } }, required: ['data_inicio', 'data_fim'] },
    run(db, a, ctx) {
      const { from, to } = vPeriod(a);
      const classId = vClass(db, a.turma_id); const studentId = vStudent(db, a.aluno_id); const shift = vShift(a.turno);
      const rows = S.getRecords(db, { from, to, classId, studentId, shift });
      const refs = { classId, studentId };
      if (!rows.length) return { data: noData(from, to), blocks: [], refs };
      const s = S.summarize(rows);
      const turmas = S.byClass(rows); const alunos = S.byStudent(rows);
      const totais = S.counts(db);
      return {
        data: {
          periodo: periodLabel(from, to), ...compactSummary(s),
          alunos_ativos_cadastrados: totais.alunosAtivos, turmas_ativas: totais.turmasAtivas,
          turma_com_mais_faltas: turmas[0] && turmas[0].A > 0 ? classRow(turmas[0]) : null,
          top5_alunos_mais_faltas: alunos.filter((x) => x.A > 0).slice(0, 5).map((x) => studentRow(ctx, x)),
          media_faltas_por_dia_letivo: s.diasComChamada ? S.round2(s.A / s.diasComChamada) : null,
        },
        blocks: [{ type: 'kpis', title: `Resumo — ${periodLabel(from, to)}`, items: [
          { label: 'Presenças', value: s.P }, { label: 'Faltas', value: s.A }, { label: 'Justificadas', value: s.J },
          { label: 'Frequência', value: s.frequencia == null ? '—' : `${String(s.frequencia).replace('.', ',')}%` },
          { label: 'Dias com chamada', value: s.diasComChamada }] }],
        refs: { ...refs, classIdTop: turmas[0] && turmas[0].class_id },
      };
    },
  },

  ranking_alunos: {
    description: 'Ranking de alunos no período. ordem: "mais_faltas" (padrão), "melhor_frequencia" ou "pior_frequencia". min_faltas filtra alunos com pelo menos N faltas não justificadas.',
    parameters: { type: 'object', properties: {
      ...P_PERIOD, turma_id: { type: 'integer' }, turno: { type: 'string', enum: svc.SHIFTS },
      ordem: { type: 'string', enum: ['mais_faltas', 'melhor_frequencia', 'pior_frequencia'] },
      limite: { type: 'integer', description: '1 a 50 (padrão 10)' }, min_faltas: { type: 'integer' },
    }, required: ['data_inicio', 'data_fim'] },
    run(db, a, ctx) {
      const { from, to } = vPeriod(a);
      const classId = vClass(db, a.turma_id); const shift = vShift(a.turno);
      const limite = vInt(a.limite, 'limite', { max: 50 }) || 10;
      const minF = vInt(a.min_faltas, 'min_faltas', { min: 0 });
      const ordem = ['melhor_frequencia', 'pior_frequencia'].includes(a.ordem) ? a.ordem : 'mais_faltas';
      const rows = S.getRecords(db, { from, to, classId, shift });
      if (!rows.length) return { data: noData(from, to), blocks: [], refs: { classId } };
      let list = S.byStudent(rows);
      if (minF != null) list = list.filter((x) => x.A >= minF);
      if (ordem === 'mais_faltas' && minF == null) list = list.filter((x) => x.A > 0);
      if (ordem === 'melhor_frequencia') list.sort((x, y) => (y.frequencia - x.frequencia) || (x.A - y.A) || (y.total - x.total));
      if (ordem === 'pior_frequencia') list.sort((x, y) => (x.frequencia - y.frequencia) || (y.A - x.A));
      const totalEncontrados = list.length;
      list = list.slice(0, limite);
      const titulo = ordem === 'mais_faltas' ? 'Alunos com mais faltas' : ordem === 'melhor_frequencia' ? 'Alunos com melhor frequência' : 'Alunos com pior frequência';
      return {
        data: { periodo: periodLabel(from, to), ordem, total_que_atendem_ao_criterio: totalEncontrados, alunos: list.map((x, i) => ({ posicao: i + 1, ...studentRow(ctx, x) })) },
        blocks: list.length ? [
          { type: 'table', title: `${titulo} — ${periodLabel(from, to)}`, columns: COLS_ALUNOS, rows: list },
          ...(ordem === 'mais_faltas' ? [barChart(`${titulo}`, list.map((x) => x.nome), list.map((x) => x.A))] : []),
        ] : [],
        refs: { classId, studentId: list[0] && list[0].student_id },
      };
    },
  },

  ranking_turmas: {
    description: 'Ranking das turmas no período. ordem: "mais_faltas" (padrão) ou "melhor_frequencia".',
    parameters: { type: 'object', properties: { ...P_PERIOD, turno: { type: 'string', enum: svc.SHIFTS }, ordem: { type: 'string', enum: ['mais_faltas', 'melhor_frequencia'] } }, required: ['data_inicio', 'data_fim'] },
    run(db, a) {
      const { from, to } = vPeriod(a); const shift = vShift(a.turno);
      const rows = S.getRecords(db, { from, to, shift });
      if (!rows.length) return { data: noData(from, to), blocks: [], refs: {} };
      const list = S.byClass(rows);
      if (a.ordem === 'melhor_frequencia') list.sort((x, y) => (y.frequencia - x.frequencia) || (x.A - y.A));
      return {
        data: { periodo: periodLabel(from, to), ordem: a.ordem || 'mais_faltas', turmas: list.map((c, i) => ({ posicao: i + 1, ...classRow(c) })) },
        blocks: [
          { type: 'table', title: `Turmas — ${periodLabel(from, to)}`, columns: COLS_TURMAS, rows: list },
          barChart('Faltas por turma', list.map((c) => c.nome), list.map((c) => c.A)),
        ],
        refs: { classId: list[0] && list[0].class_id },
      };
    },
  },

  serie_temporal: {
    description: 'Evolução das faltas ao longo do tempo (por dia, semana ou mês). Indica também o dia/semana/mês com mais faltas.',
    parameters: { type: 'object', properties: { ...P_PERIOD, agrupamento: { type: 'string', enum: ['dia', 'semana', 'mes'] }, turma_id: { type: 'integer' }, aluno_id: { type: 'integer' } }, required: ['data_inicio', 'data_fim'] },
    run(db, a) {
      const { from, to } = vPeriod(a);
      const classId = vClass(db, a.turma_id); const studentId = vStudent(db, a.aluno_id);
      const kind = ['dia', 'semana', 'mes'].includes(a.agrupamento) ? a.agrupamento : 'dia';
      const rows = S.getRecords(db, { from, to, classId, studentId });
      if (!rows.length) return { data: noData(from, to), blocks: [], refs: { classId, studentId } };
      const serie = S.timeline(rows, kind);
      const max = [...serie].sort((x, y) => (y.A - x.A) || (y.indiceFaltas - x.indiceFaltas))[0];
      return {
        data: {
          periodo: periodLabel(from, to), agrupamento: kind,
          maior_numero_de_faltas: { periodo: max.rotulo, faltas: max.A, indice_faltas_pct: max.indiceFaltas },
          serie: serie.map((s) => ({ periodo: s.rotulo, faltas: s.A, justificadas: s.J, presencas: s.P, frequencia_pct: s.frequencia })),
        },
        blocks: [lineChart(`Faltas por ${kind === 'mes' ? 'mês' : kind} — ${periodLabel(from, to)}`, serie)],
        refs: { classId, studentId },
      };
    },
  },

  medias_faltas: {
    description: 'Médias de faltas não justificadas: da escola (por dia/semana/mês/ano com chamada), por turma e por aluno. Considera apenas períodos com chamada registrada.',
    parameters: { type: 'object', properties: { ...P_PERIOD, turma_id: { type: 'integer' }, turno: { type: 'string', enum: svc.SHIFTS } }, required: ['data_inicio', 'data_fim'] },
    run(db, a) {
      const { from, to } = vPeriod(a);
      const classId = vClass(db, a.turma_id); const shift = vShift(a.turno);
      const rows = S.getRecords(db, { from, to, classId, shift });
      if (!rows.length) return { data: noData(from, to), blocks: [], refs: { classId } };
      const m = S.averages(rows); const s = S.summarize(rows);
      const tbl = ['dia', 'semana', 'mes', 'ano'].map((k) => ({ periodo: { dia: 'Diária', semana: 'Semanal', mes: 'Mensal', ano: 'Anual' }[k], escola: m[k].escola, turma: m[k].turma, aluno: m[k].aluno, periodos: m[k].periodos }));
      return {
        data: { periodo: periodLabel(from, to), total_faltas: s.A, total_justificadas: s.J, explicacao: 'escola = faltas ÷ períodos com chamada; turma = faltas ÷ (turma × período com chamada); aluno = faltas ÷ (aluno × período com registro)', medias: tbl },
        blocks: [{ type: 'table', title: `Médias de faltas — ${periodLabel(from, to)}`, columns: [
          { key: 'periodo', label: 'Média' }, { key: 'escola', label: 'Escola', align: 'right' }, { key: 'turma', label: 'Por turma', align: 'right' },
          { key: 'aluno', label: 'Por aluno', align: 'right' }, { key: 'periodos', label: 'Períodos com chamada', align: 'right' }], rows: tbl }],
        refs: { classId },
      };
    },
  },

  comparar_periodos: {
    description: 'Compara a frequência entre dois períodos (ex.: esta semana × semana anterior, este mês × mês passado).',
    parameters: { type: 'object', properties: {
      a_inicio: { type: 'string' }, a_fim: { type: 'string' }, a_rotulo: { type: 'string' },
      b_inicio: { type: 'string' }, b_fim: { type: 'string' }, b_rotulo: { type: 'string' },
      turma_id: { type: 'integer' }, aluno_id: { type: 'integer' },
    }, required: ['a_inicio', 'a_fim', 'b_inicio', 'b_fim'] },
    run(db, a) {
      const pa = vPeriod({ data_inicio: a.a_inicio, data_fim: a.a_fim });
      const pb = vPeriod({ data_inicio: a.b_inicio, data_fim: a.b_fim });
      const classId = vClass(db, a.turma_id); const studentId = vStudent(db, a.aluno_id);
      const sa = S.summarize(S.getRecords(db, { ...pa, classId, studentId }));
      const sb = S.summarize(S.getRecords(db, { ...pb, classId, studentId }));
      const la = svc.clean(a.a_rotulo, 60) || periodLabel(pa.from, pa.to);
      const lb = svc.clean(a.b_rotulo, 60) || periodLabel(pb.from, pb.to);
      const rowsT = [
        { periodo: la, ...sa, mediaDia: sa.diasComChamada ? S.round2(sa.A / sa.diasComChamada) : null },
        { periodo: lb, ...sb, mediaDia: sb.diasComChamada ? S.round2(sb.A / sb.diasComChamada) : null },
      ];
      return {
        data: {
          periodo_a: { rotulo: la, intervalo: periodLabel(pa.from, pa.to), ...compactSummary(sa) },
          periodo_b: { rotulo: lb, intervalo: periodLabel(pb.from, pb.to), ...compactSummary(sb) },
          diferenca_frequencia_pp: sa.frequencia != null && sb.frequencia != null ? S.round1(sa.frequencia - sb.frequencia) : null,
          diferenca_faltas: sa.A - sb.A,
          observacao: 'Compare preferencialmente índices (%) e médias por dia, pois o número de dias com chamada pode variar.',
        },
        blocks: [{ type: 'table', title: 'Comparação de períodos', columns: [
          { key: 'periodo', label: 'Período' }, { key: 'diasComChamada', label: 'Dias c/ chamada', align: 'right' },
          { key: 'A', label: 'Faltas', align: 'right' }, { key: 'J', label: 'Justificadas', align: 'right' },
          { key: 'mediaDia', label: 'Faltas/dia', align: 'right' }, { key: 'frequencia', label: 'Frequência', align: 'right', format: 'pct' }], rows: rowsT },
        { type: 'chart', chart: 'bar', title: 'Faltas por período', labels: [la, lb], series: [{ label: 'Faltas', data: [sa.A, sb.A] }, { label: 'Justificadas', data: [sa.J, sb.J] }] }],
        refs: { classId, studentId },
      };
    },
  },

  comparar_turmas: {
    description: 'Compara a frequência de duas ou mais turmas no período.',
    parameters: { type: 'object', properties: { ...P_PERIOD, turma_ids: { type: 'array', items: { type: 'integer' } } }, required: ['data_inicio', 'data_fim', 'turma_ids'] },
    run(db, a) {
      const { from, to } = vPeriod(a);
      if (!Array.isArray(a.turma_ids) || a.turma_ids.length < 2 || a.turma_ids.length > 20) throw new ToolError('Informe de 2 a 20 turma_ids.');
      const ids = a.turma_ids.map((id) => vClass(db, id));
      const rows = S.getRecords(db, { from, to, classIds: ids });
      const list = S.byClass(rows);
      const missing = ids.filter((id) => !list.some((c) => c.class_id === id))
        .map((id) => svc.getClass(db, id).name);
      return {
        data: { periodo: periodLabel(from, to), turmas: list.map(classRow), turmas_sem_chamada_no_periodo: missing },
        blocks: list.length ? [
          { type: 'table', title: `Comparação de turmas — ${periodLabel(from, to)}`, columns: COLS_TURMAS, rows: list },
          { type: 'chart', chart: 'bar', title: 'Frequência por turma (%)', labels: list.map((c) => c.nome), series: [{ label: 'Frequência %', data: list.map((c) => c.frequencia) }] },
        ] : [],
        refs: { classId: list[0] && list[0].class_id },
      };
    },
  },

  relatorio_aluno: {
    description: 'Relatório individual de um aluno: totais, frequência, faltas por mês, datas das faltas, maior sequência de faltas e padrões.',
    parameters: { type: 'object', properties: { aluno_id: { type: 'integer' }, ...P_PERIOD }, required: ['aluno_id', 'data_inicio', 'data_fim'] },
    run(db, a, ctx) {
      const studentId = vStudent(db, a.aluno_id);
      if (!studentId) throw new ToolError('aluno_id é obrigatório.');
      const { from, to } = vPeriod(a);
      const st = svc.getStudent(db, studentId);
      const rows = S.getRecords(db, { from, to, studentId });
      const refs = { studentId, classId: st.class_id };
      if (!rows.length) return { data: { aluno: nm(ctx, st.id, st.name), turma: st.class_name, situacao: st.status, ...noData(from, to, ' para este aluno') }, blocks: [], refs };
      const s = S.summarize(rows); const meses = S.timeline(rows, 'mes');
      const faltas = rows.filter((r) => r.status !== 'P').map((r) => ({ data: D.fmtBR(r.date), dia_semana: D.DIAS_SEMANA[D.weekday(r.date)], turma: r.class_name, tipo: r.status === 'A' ? 'Falta' : 'Justificada' }));
      const seq = streaks(rows).get(studentId) || 0; const wd = weekdayPattern(rows).get(studentId) || null;
      return {
        data: {
          aluno: nm(ctx, st.id, st.name), turma_atual: st.class_name, situacao: st.status, periodo: periodLabel(from, to),
          ...compactSummary(s), maior_sequencia_de_faltas: seq, concentracao_dia_da_semana: wd,
          abaixo_de_75_pct: s.frequencia != null && s.frequencia < 75,
          por_mes: meses.map((m) => ({ mes: m.rotulo, faltas: m.A, justificadas: m.J, frequencia_pct: m.frequencia })),
          datas_das_faltas: faltas.slice(0, 60),
        },
        blocks: [
          { type: 'kpis', title: `${st.name} — ${periodLabel(from, to)}`, items: [
            { label: 'Presenças', value: s.P }, { label: 'Faltas', value: s.A }, { label: 'Justificadas', value: s.J },
            { label: 'Frequência', value: `${String(s.frequencia).replace('.', ',')}%` }, { label: 'Maior sequência', value: seq }] },
          { type: 'table', title: 'Faltas por mês', columns: [{ key: 'rotulo', label: 'Mês' }, { key: 'A', label: 'Faltas', align: 'right' }, { key: 'J', label: 'Justificadas', align: 'right' }, { key: 'P', label: 'Presenças', align: 'right' }, { key: 'frequencia', label: 'Frequência', align: 'right', format: 'pct' }], rows: meses },
          { type: 'table', title: 'Datas das faltas', columns: [{ key: 'data', label: 'Data' }, { key: 'dia_semana', label: 'Dia' }, { key: 'turma', label: 'Turma' }, { key: 'tipo', label: 'Tipo' }], rows: faltas },
        ],
        refs,
      };
    },
  },

  padroes_faltas: {
    description: 'Análise inteligente: alunos com padrão recorrente (frequência < 75%, sequências de 3+ faltas, concentração num dia da semana), turmas que precisam de atenção e tendência de aumento/redução das faltas.',
    parameters: { type: 'object', properties: { ...P_PERIOD, turma_id: { type: 'integer' } }, required: ['data_inicio', 'data_fim'] },
    run(db, a, ctx) {
      const { from, to } = vPeriod(a); const classId = vClass(db, a.turma_id);
      const rows = S.getRecords(db, { from, to, classId });
      if (!rows.length) return { data: noData(from, to), blocks: [], refs: { classId } };
      const alunos = S.byStudent(rows); const turmas = S.byClass(rows); const geral = S.summarize(rows);
      const seq = streaks(rows); const wd = weekdayPattern(rows);
      const alertas = [];
      for (const x of alunos) {
        const motivos = [];
        const amostra = x.total >= 8; // evita alarmes com poucas chamadas (ex.: 2 faltas em 4 dias)
        if (amostra && x.frequencia != null && x.frequencia < 75) motivos.push(`frequência ${br(x.frequencia)}% (abaixo de 75%)`);
        else if (amostra && x.frequencia != null && x.frequencia < 85 && x.A >= 3) motivos.push(`frequência ${br(x.frequencia)}% (zona de atenção)`);
        if ((seq.get(x.student_id) || 0) >= 3) motivos.push(`${seq.get(x.student_id)} faltas seguidas`);
        if (wd.has(x.student_id)) { const w = wd.get(x.student_id); motivos.push(`${w.faltas} de ${w.de} faltas às ${w.dia}s`); }
        if (motivos.length) alertas.push({ ...x, motivos: motivos.join('; ') });
      }
      alertas.sort(S.rankSort);
      const media = geral.indiceFaltas || 0;
      const turmasAtencao = turmas.filter((c) => c.A > 0 && ((c.indiceFaltas || 0) >= media * 1.25 || (c.frequencia || 100) < 85))
        .map((c) => ({ ...c, motivo: `índice de faltas ${br(c.indiceFaltas)}%, média da escola ${br(media)}%` }));
      const tend = trend(rows);
      return {
        data: {
          periodo: periodLabel(from, to), indice_faltas_escola_pct: geral.indiceFaltas, frequencia_escola_pct: geral.frequencia,
          alunos_em_alerta: alertas.slice(0, 20).map((x) => ({ ...studentRow(ctx, x), motivos: x.motivos })), total_alunos_em_alerta: alertas.length,
          turmas_que_precisam_de_atencao: turmasAtencao.map((c) => ({ ...classRow(c), motivo: c.motivo })),
          tendencia: tend,
        },
        blocks: [
          ...(alertas.length ? [{ type: 'table', title: 'Alunos com padrão de faltas', columns: [...COLS_ALUNOS, { key: 'motivos', label: 'Motivos' }], rows: alertas.slice(0, 30) }] : []),
          ...(turmasAtencao.length ? [{ type: 'table', title: 'Turmas que precisam de atenção', columns: [...COLS_TURMAS, { key: 'motivo', label: 'Motivo' }], rows: turmasAtencao }] : []),
          ...(tend.suficiente ? [{ type: 'chart', chart: 'line', title: `Índice de faltas por ${tend.agrupamento === 'mes' ? 'mês' : 'semana'} (%)`, labels: tend.serie.map((s) => s.periodo), series: [{ label: 'Índice de faltas %', data: tend.serie.map((s) => s.indice_faltas_pct) }] }] : []),
        ],
        refs: { classId },
      };
    },
  },

  chamadas_do_dia: {
    description: 'Chamadas registradas em uma data: turmas, presentes, ausentes (lista nominal), justificadas e turmas ainda sem chamada.',
    parameters: { type: 'object', properties: { data: { type: 'string', description: 'AAAA-MM-DD' }, turma_id: { type: 'integer' } }, required: ['data'] },
    run(db, a, ctx) {
      if (!D.isValidDate(a.data)) throw new ToolError('data deve estar no formato AAAA-MM-DD.');
      const classId = vClass(db, a.turma_id);
      const info = svc.dayInfo(db, a.data);
      const rolls = svc.listRolls(db, { from: a.data, to: a.data, classId });
      const rows = S.getRecords(db, { from: a.data, to: a.data, classId });
      const aus = rows.filter((r) => r.status !== 'P').map((r) => ({ aluno: nm(ctx, r.student_id, r.student_name), nome: r.student_name, turma: r.class_name, tipo: r.status === 'A' ? 'Falta' : 'Justificada' }));
      const pend = info.semAula ? [] : S.pendingClasses(db, a.data).filter((c) => !classId || c.id === classId);
      return {
        data: {
          data: D.fmtBR(a.data), dia_semana: info.diaSemana, dia_sem_aula: info.semAula, fim_de_semana: info.fimDeSemana,
          chamadas: rolls.map((r) => ({ turma: r.turma, presentes: r.P, faltas: r.A, justificadas: r.J, frequencia_pct: r.frequencia, desconsiderada_no_calculo: r.desconsiderada })),
          total_faltas: rows.filter((r) => r.status === 'A').length, total_justificadas: rows.filter((r) => r.status === 'J').length,
          ausentes: aus.map(({ nome, ...x }) => x), turmas_sem_chamada: pend.map((c) => c.name),
        },
        blocks: [
          ...(rolls.length ? [{ type: 'table', title: `Chamadas de ${D.fmtBR(a.data)}`, columns: [{ key: 'turma', label: 'Turma' }, { key: 'P', label: 'Presentes', align: 'right' }, { key: 'A', label: 'Faltas', align: 'right' }, { key: 'J', label: 'Justificadas', align: 'right' }, { key: 'frequencia', label: 'Frequência', align: 'right', format: 'pct' }], rows: rolls }] : []),
          ...(aus.length ? [{ type: 'table', title: 'Alunos ausentes', columns: [{ key: 'nome', label: 'Aluno' }, { key: 'turma', label: 'Turma' }, { key: 'tipo', label: 'Tipo' }], rows: aus }] : []),
        ],
        refs: { classId },
      };
    },
  },

  calendario_escolar: {
    description: 'Calendário escolar: feriados, férias, recessos, dias sem aula, ano letivo (início/fim) e número de dias letivos com chamada no período.',
    parameters: { type: 'object', properties: { ...P_PERIOD }, required: ['data_inicio', 'data_fim'] },
    run(db, a) {
      const { from, to } = vPeriod(a);
      const evs = svc.listEvents(db, from, to);
      const years = all(db, 'SELECT * FROM school_years WHERE year BETWEEN ? AND ?', Number(from.slice(0, 4)), Number(to.slice(0, 4)));
      const dias = new Set(S.getRecords(db, { from, to }).map((r) => r.date));
      const rows = evs.map((e) => ({ inicio: D.fmtBR(e.start_date), fim: D.fmtBR(e.end_date), tipo: S.TYPE_LABEL[e.type], descricao: e.description }));
      return {
        data: { periodo: periodLabel(from, to), anos_letivos: years.map((y) => ({ ano: y.year, inicio: D.fmtBR(y.start_date), fim: D.fmtBR(y.end_date) })), eventos: rows, dias_letivos_com_chamada: dias.size },
        blocks: rows.length ? [{ type: 'table', title: 'Calendário escolar', columns: [{ key: 'inicio', label: 'Início' }, { key: 'fim', label: 'Fim' }, { key: 'tipo', label: 'Tipo' }, { key: 'descricao', label: 'Descrição' }], rows }] : [],
        refs: {},
      };
    },
  },
};

/** Definições no formato de "tools" da API de chat (function calling). */
function toolDefinitions() {
  return Object.entries(TOOLS).map(([name, t]) => ({ type: 'function', function: { name, description: t.description, parameters: t.parameters } }));
}

function runTool(db, name, args, ctx = {}) {
  const t = TOOLS[name];
  if (!t) return { ok: false, data: { erro: `Ferramenta desconhecida: ${name}` }, blocks: [], refs: {} };
  try {
    const r = t.run(db, args && typeof args === 'object' ? args : {}, ctx);
    return { ok: true, ...r };
  } catch (e) {
    if (e instanceof ToolError || e instanceof svc.AppError) return { ok: false, data: { erro: e.message }, blocks: [], refs: {} };
    throw e;
  }
}

module.exports = { TOOLS, toolDefinitions, runTool, ToolError, trend, streaks, weekdayPattern, periodLabel };

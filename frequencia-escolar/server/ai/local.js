'use strict';
/**
 * Motor de linguagem natural LOCAL (funciona sem chave de API e sem enviar dados para fora).
 * Interpreta a pergunta (período, turma, aluno, intenção), consulta as MESMAS ferramentas
 * validadas usadas pelo modelo de linguagem e redige a resposta com interpretação dos números.
 */
const D = require('../dates');
const svc = require('../services');
const { runTool } = require('./tools');
const { presets, monthRange } = require('./periods');

const norm = (s) => String(s || '').toLowerCase().replace(/[º°]/g, 'o').replace(/ª/g, 'a')
  .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
const fmtN = (n) => (n == null ? '—' : String(n).replace('.', ','));
const fmtP = (n) => (n == null ? '—' : `${fmtN(n)}%`);
const plural = (n, s, p) => `${fmtN(n)} ${n === 1 ? s : p}`;

const NUM_WORDS = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12, quinze: 15, vinte: 20, trinta: 30 };
const MONTHS = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const STOP_NAMES = new Set(['aluno', 'aluna', 'alunos', 'turma', 'turmas', 'qual', 'quais', 'quantas', 'quantos', 'escola', 'faltas', 'falta', 'semana', 'hoje', 'ontem', 'maior', 'menor', 'melhor', 'pior', 'frequencia', 'media', 'mes', 'ano', 'dia', 'mais', 'menos', 'compare', 'relatorio', 'gere', 'faca', 'para', 'sobre', 'entre', 'esta', 'este', 'neste', 'nesta', 'como', 'todos', 'todas', 'geral']);

function numberIn(q, re) {
  const m = q.match(re);
  if (!m) return null;
  const v = m[1];
  return /^\d+$/.test(v) ? Number(v) : NUM_WORDS[v] || null;
}
const NUM = '(\\d{1,3}|um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|quinze|vinte|trinta)';

/* ------------------------------ período ------------------------------ */

function parseDateToken(tok, today) {
  const m = tok.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/);
  if (!m) return null;
  let y = m[3] ? Number(m[3]) : Number(today.slice(0, 4));
  if (y < 100) y += 2000;
  const s = `${y}-${String(m[2]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`;
  return D.isValidDate(s) ? s : null;
}

function parsePeriod(q, today, ctx, ui) {
  const p = presets(today);
  const pick = (k) => ({ ...p[k], explicito: true });
  const dates = (q.match(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g) || []).map((t) => parseDateToken(t, today)).filter(Boolean);
  if (dates.length >= 2) {
    const [a, b] = [dates[0], dates[1]].sort();
    return { rotulo: `${D.fmtBR(a)} a ${D.fmtBR(b)}`, from: a, to: b, explicito: true };
  }
  if (dates.length === 1) return { rotulo: D.fmtBR(dates[0]), from: dates[0], to: dates[0], explicito: true };
  if (/\bperiodo (selecionado|filtrado)|\bfiltro\b/.test(q) && ui && ui.from && ui.to) return { rotulo: `período selecionado (${D.fmtBR(ui.from)} a ${D.fmtBR(ui.to)})`, from: ui.from, to: ui.to, explicito: true };
  if (/\banteontem\b/.test(q)) return pick('anteontem');
  if (/\bontem\b/.test(q)) return pick('ontem');
  if (/\bhoje\b|\bdo dia\b|\bno dia\b(?! \d)/.test(q)) return pick('hoje');
  if (/(semana passada|semana anterior|ultima semana)/.test(q) && !/compar/.test(q)) return pick('semana_passada');
  if (/(esta|nesta|essa|nessa|desta|dessa) semana|semana atual|\bna semana\b|\bda semana\b/.test(q)) return pick('esta_semana');
  if (/ultimos (3|tres) meses|ultimo trimestre/.test(q)) return pick('ultimos_3_meses');
  const nd = numberIn(q, new RegExp(`ultimos ${NUM} dias`));
  if (nd) return { rotulo: `últimos ${nd} dias`, from: D.addDays(today, -(nd - 1)), to: today, explicito: true };
  if (/(mes passado|mes anterior|ultimo mes)/.test(q) && !/compar/.test(q)) return pick('mes_passado');
  for (let i = 0; i < 12; i++) {
    const re = new RegExp(`\\b${MONTHS[i]}\\b(?:\\s+de\\s+(\\d{4}))?`);
    const m = q.match(re);
    if (m) {
      let y = m[1] ? Number(m[1]) : Number(today.slice(0, 4));
      if (!m[1] && i + 1 > Number(today.slice(5, 7))) y -= 1;
      return { ...monthRange(y, i + 1), explicito: true };
    }
  }
  const yearM = q.match(/\b(20\d{2})\b/);
  const sem = /(primeiro|1o|1) semestre/.test(q) ? 1 : /(segundo|2o|2) semestre/.test(q) ? 2 : 0;
  if (sem) {
    const y = yearM ? Number(yearM[1]) : Number(today.slice(0, 4));
    return sem === 1 ? { rotulo: `1º semestre de ${y}`, from: `${y}-01-01`, to: `${y}-06-30`, explicito: true }
      : { rotulo: `2º semestre de ${y}`, from: `${y}-07-01`, to: `${y}-12-31`, explicito: true };
  }
  if (/(este|neste|esse|nesse|deste|desse) mes|mes atual|\bno mes\b|\bdo mes\b|\bmensal/.test(q)) return pick('este_mes');
  if (/(ano passado|ano anterior)/.test(q)) return pick('ano_passado');
  if (yearM) { const y = yearM[1]; return { rotulo: `ano de ${y}`, from: `${y}-01-01`, to: `${y}-12-31`, explicito: true }; }
  if (/(este|neste|esse|nesse|deste|desse|durante o|no|do) ano|ano atual|ano letivo|anual/.test(q)) return pick('este_ano');
  if (ctx.period) return { ...ctx.period, explicito: false };
  return { ...p.este_ano, explicito: false };
}

/* ------------------------------ entidades ------------------------------ */

function findClasses(db, q, today) {
  const classes = svc.listClasses(db, { includeArchived: true });
  const year = Number(today.slice(0, 4));
  const found = new Map();
  for (const c of classes) {
    const n = norm(c.name);
    if (n.length >= 2 && new RegExp(`(^|[^a-z0-9])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`).test(q)) found.set(c.id, c);
  }
  if (!found.size) {
    // "8o ano", "7o e 8o ano", "8 ano", "turma do 8o"
    const nums = new Set();
    for (const m of q.matchAll(/\b(\d{1,2})\s*o\b/g)) nums.add(Number(m[1]));
    for (const m of q.matchAll(/\b(\d{1,2})\s*(?:ano|serie)\b/g)) nums.add(Number(m[1]));
    for (const n of nums) {
      for (const c of classes) {
        const g = norm(`${c.grade} ${c.name}`);
        if (new RegExp(`(^|[^0-9])${n}\\s*o?\\b`).test(g)) found.set(c.id, c);
      }
    }
    // Preferir turmas do ano corrente quando houver turmas de vários anos.
    if (found.size > 1) {
      const cur = [...found.values()].filter((c) => c.year === year && !c.archived);
      if (cur.length) { found.clear(); cur.forEach((c) => found.set(c.id, c)); }
    }
  }
  return [...found.values()];
}

function findStudents(db, q, original) {
  const students = svc.listStudents(db, { status: 'todos' });
  const full = students.filter((s) => q.includes(norm(s.name)));
  if (full.length) return full;
  const words = q.split(/[^a-z]+/).filter((w) => w.length >= 3 && !STOP_NAMES.has(w));
  // Só considera palavras que aparecem com inicial maiúscula na pergunta original (nomes próprios),
  // a menos que a pergunta fale explicitamente de "aluno/aluna".
  const caps = new Set((original.match(/\b[A-ZÀ-Ý][a-zà-ÿ]{2,}\b/g) || []).map(norm));
  const explicit = /\balun[oa]\b|\bdo [a-z]+$|\bda [a-z]+$/.test(q);
  const cand = students.filter((s) => {
    const parts = norm(s.name).split(' ');
    return words.some((w) => parts[0] === w && (caps.has(w) || explicit));
  });
  if (cand.length <= 1) return cand;
  const better = cand.filter((s) => norm(s.name).split(' ').slice(1).some((p) => p.length > 2 && words.includes(p)));
  return better.length ? better : cand;
}

/* ------------------------------ intenção ------------------------------ */

function detectIntent(q) {
  const has = (re) => re.test(q);
  if (has(/^(oi|ola|bom dia|boa tarde|boa noite|ajuda|help)\b|o que (voce|vc) (sabe|pode|faz)|como (te|lhe) (uso|usar)/) && q.length < 60) return 'ajuda';
  if (has(/relatorio individual|relatorio d[oa] alun|ficha d[oa] alun/)) return 'aluno';
  if (has(/analise geral|relatorio (completo|geral)|principais indicadores|principais problemas|como (esta|estao|foi|anda) a frequencia|resumo (da|de) frequencia|panorama|resum[oa]/)) return 'analise';
  if (has(/melhorou|piorou|tendencia|aument|reduz|diminu|evolu/) && !has(/compar/)) return 'tendencia';
  if (has(/compar|\bversus\b|\bvs\b| x /)) return 'comparar';
  if (has(/padrao|recorrent|frequentemente|precisa[m]? de (maior |mais )?atencao|em risco|alerta|preocup|evasao|faltando muito/)) return 'padroes';
  if (has(/\bmedia/)) return 'media';
  if (has(/(qual|que) (foi )?o dia|dia com (maior|mais)|dia (de|com) mais/)) return 'pico_dia';
  if (has(/(qual|que) (foi )?o mes|mes com (maior|mais)|mes (de|com) mais/)) return 'pico_mes';
  if (has(/(qual|que) (foi )?a semana|semana com (maior|mais)/)) return 'pico_semana';
  if (has(/feriado|ferias|calendario|recesso|dias letivos|ano letivo (comeca|termina|inicia|encerra)|(inicio|fim|encerramento) do ano letivo|(quando|que dia) .*(comeca|inicia|termina|encerra)/)) return 'calendario';
  if (has(/quantas turmas|quantos alunos (temos|cadastrad|matricul|tem a escola|ha)|alunos por turma|turmas cadastradas|lista(r)? (as )?turmas/)) return 'cadastro';
  if (has(/melhor frequencia|maior frequencia|mais assiduo|menos falt/)) return 'melhor';
  if (has(/pior frequencia|menor frequencia/)) return 'pior';
  if (has(/mais de \S+ (vezes|faltas)|pelo menos \S+ (vezes|faltas)|acima de \S+ faltas/)) return 'min_faltas';
  if (has(/quem faltou|faltaram (hoje|ontem)|chamada(s)? (de|do dia|realizada)|ausentes (de )?(hoje|ontem)/)) return 'dia';
  if (has(/turma/) && has(/mais falt|maior (numero|quantidade|indice) de (faltas|ausencias)|mais ausen|ranking/) && !has(/\balun[oa]s?\b/)) return 'ranking_turmas';
  if (has(/alun[oa]s?|estudantes?|quem mais|ranking|\btop\b/) && has(/mais falt|maior(es)? (numero|quantidade) de (faltas|ausencias)|mais ausen|ranking|\btop\b|faltaram mais|faltou mais|mais faltaram|mais faltou/)) return 'ranking_alunos';
  if (has(/percentual|frequencia (geral|da escola)|taxa de/)) return 'resumo';
  if (has(/quant[oa]s? (alunos )?faltaram|quantas faltas|numero de faltas|total de faltas|quantas ausencias|quantos ausentes|faltas tivemos/)) return 'contagem';
  if (has(/frequencia/)) return 'resumo';
  return 'resumo';
}

/* ------------------------------ respostas ------------------------------ */

const HELP = [
  'Sou o **Assistente de Frequência**. Respondo com base nas chamadas registradas no sistema. Exemplos do que posso fazer:',
  '- **Rankings:** "Quais são os cinco alunos com mais faltas este mês?", "Qual turma mais faltou na semana?"',
  '- **Contagens:** "Quantos alunos faltaram ontem?", "Quantas faltas tivemos no primeiro semestre?"',
  '- **Médias e tendências:** "Qual a média de faltas por dia?", "A frequência melhorou nos últimos três meses?"',
  '- **Comparações:** "Compare o 7º e o 8º ano", "Compare esta semana com a anterior"',
  '- **Alunos:** "Gere um relatório individual do aluno João", "Quais alunos faltaram mais de cinco vezes neste mês?"',
  '- **Análises:** "Faça uma análise geral da frequência", "Quais turmas precisam de maior atenção?"',
  '',
  'Se você não indicar o período, considero o **ano atual** (ou o último período citado na conversa).',
].join('\n');

function previousEquivalent(per) {
  const len = D.diffDays(per.from, per.to) + 1;
  // Mês completo → mês anterior; semana → semana anterior; caso geral → mesmo número de dias antes.
  if (per.from.endsWith('-01') && per.to === D.monthEnd(per.from)) {
    const ref = D.addMonths(per.from, -1);
    return { rotulo: `${D.MESES[Number(ref.slice(5, 7)) - 1]} de ${ref.slice(0, 4)}`, from: ref, to: D.monthEnd(ref) };
  }
  const y0 = Number(per.from.slice(0, 4));
  if (per.from === `${y0}-01-01` && per.to === `${y0}-06-30`) return { rotulo: `2º semestre de ${y0 - 1}`, from: `${y0 - 1}-07-01`, to: `${y0 - 1}-12-31` };
  if (per.from === `${y0}-07-01` && per.to === `${y0}-12-31`) return { rotulo: `1º semestre de ${y0}`, from: `${y0}-01-01`, to: `${y0}-06-30` };
  if (per.from.endsWith('-01-01') && per.to.endsWith('-12-31') && per.from.slice(0, 4) === per.to.slice(0, 4)) {
    const y = Number(per.from.slice(0, 4)) - 1;
    return { rotulo: `ano de ${y}`, from: `${y}-01-01`, to: `${y}-12-31` };
  }
  return { rotulo: `período anterior (${D.fmtBR(D.addDays(per.from, -len))} a ${D.fmtBR(D.addDays(per.from, -1))})`, from: D.addDays(per.from, -len), to: D.addDays(per.from, -1) };
}

function interpretFreq(f) {
  if (f == null) return '';
  if (f >= 95) return 'um nível **excelente** de frequência';
  if (f >= 90) return 'um nível **bom** de frequência';
  if (f >= 85) return 'um nível **razoável**, que merece acompanhamento';
  if (f >= 75) return 'um nível **preocupante**, próximo do mínimo de 75% exigido pela LDB';
  return 'um nível **crítico**, abaixo do mínimo de 75% exigido pela LDB';
}

function noDataMsg(per, extra = '') {
  return `Não encontrei chamadas registradas em dias letivos para **${per.rotulo}**${extra}. Sem chamadas registradas não há como calcular faltas ou frequência — não vou estimar números.`;
}

/** Executa a pergunta e devolve { text, blocks, context, tools }. */
function answer(db, question, context = {}, opts = {}) {
  const today = opts.today || D.today();
  const original = String(question || '');
  const q = norm(original);
  const ctx = { ...context };
  const used = [];
  const blocks = [];
  const call = (name, args) => {
    const r = runTool(db, name, args, { pseudo: false });
    used.push({ name, args, ok: r.ok });
    if (r.ok) blocks.push(...(r.blocks || []));
    return r;
  };

  let intent = detectIntent(q);
  if (intent === 'ajuda') return { text: HELP, blocks: [], context: ctx, tools: used };

  let per = parsePeriod(q, today, ctx, opts.ui);
  // Perguntas de "pico"/tendência sem período explícito olham o ano inteiro, não o último período citado.
  if (!per.explicito && ['pico_mes', 'pico_semana', 'pico_dia'].includes(intent)) per = { ...presets(today).este_ano, explicito: false };
  const pargs = { data_inicio: per.from, data_fim: per.to };
  const periodNote = per.explicito ? '' : ` _(período não informado — considerei ${per.rotulo})_`;

  // Entidades + referências ao contexto ("nela", "dessa turma", "ele", "desse aluno")
  let classes = findClasses(db, q, today);
  let students = findStudents(db, q, original);
  const refClass = /\b(nela|dela|nessa turma|dessa turma|essa turma|desta turma|nesta turma|mesma turma)\b/.test(q);
  const refStudent = /\b(ele|dele|desse aluno|deste aluno|esse aluno|essa aluna|dessa aluna|mesmo aluno)\b/.test(q);
  if (!classes.length && refClass && ctx.classId) {
    try { classes = [svc.getClass(db, ctx.classId)]; } catch { /* turma removida */ }
  }
  if (!students.length && refStudent && ctx.studentId) {
    try { students = [svc.getStudent(db, ctx.studentId)]; } catch { /* aluno removido */ }
  }
  const one = classes.length === 1 ? classes[0] : null;
  const classIds = classes.map((c) => c.id);
  const classLabel = classes.map((c) => c.name).join(', ');

  if (students.length > 1 && ['aluno', 'contagem', 'resumo'].includes(intent) && students.length <= 8) {
    const lst = students.map((s) => `- ${s.name} (${s.class_name || 'sem turma'}, ${s.status})`).join('\n');
    return { text: `Encontrei mais de um aluno com esse nome. Qual deles?\n\n${lst}\n\nRepita a pergunta com o nome completo.`, blocks: [], context: ctx, tools: used };
  }
  const student = students.length === 1 ? students[0] : null;
  if (student && !['ranking_alunos', 'ranking_turmas', 'comparar', 'cadastro', 'calendario', 'padroes'].includes(intent)) intent = intent === 'tendencia' ? 'tendencia' : 'aluno';
  if (intent === 'ranking_turmas' && one && /\balun/.test(q)) intent = 'ranking_alunos';

  // Agregação por grupo de turmas (ex.: "8º ano" = 8º A + 8º B)
  const classArg = one ? { turma_id: one.id } : {};
  let text = '';

  const remember = (extra = {}) => {
    ctx.period = { rotulo: per.rotulo, from: per.from, to: per.to };
    Object.assign(ctx, extra);
  };

  switch (intent) {
    case 'cadastro': {
      const r = call('listar_turmas', {});
      const d = r.data;
      text = d.total_turmas
        ? `A escola tem **${plural(d.total_turmas, 'turma ativa', 'turmas ativas')}** e **${plural(d.total_alunos_ativos, 'aluno ativo', 'alunos ativos')}**.\n\n${d.turmas.map((t) => `- **${t.turma}** (${t.serie || 'série não informada'}, ${t.turno}, ${t.ano}): ${plural(t.alunos_ativos, 'aluno', 'alunos')}`).join('\n')}`
        : 'Ainda não há turmas cadastradas. Cadastre-as na aba **Turmas e Alunos**.';
      break;
    }
    case 'calendario': {
      const y = Number((per.explicito ? per.from : today).slice(0, 4));
      const r = call('calendario_escolar', per.explicito ? pargs : { data_inicio: `${y}-01-01`, data_fim: `${y}-12-31` });
      const d = r.data;
      const anos = d.anos_letivos.filter((a) => a.inicio || a.fim);
      text = `**Calendário escolar — ${d.periodo}**\n\n`;
      text += anos.length ? anos.map((a) => `- Ano letivo ${a.ano}: início em **${a.inicio || 'não definido'}**, encerramento em **${a.fim || 'não definido'}**`).join('\n') + '\n' : '- Datas de início/encerramento do ano letivo ainda não cadastradas.\n';
      text += d.eventos.length ? `\n**Datas especiais (${d.eventos.length}):**\n${d.eventos.slice(0, 20).map((e) => `- ${e.inicio === e.fim ? e.inicio : `${e.inicio} a ${e.fim}`} — ${e.tipo}${e.descricao ? `: ${e.descricao}` : ''}`).join('\n')}` : '\nNenhum feriado, férias ou recesso cadastrado nesse período.';
      text += `\n\nDias letivos com chamada registrada: **${d.dias_letivos_com_chamada}**.`;
      break;
    }
    case 'dia': {
      const r = call('chamadas_do_dia', { data: per.from, ...classArg });
      const d = r.data;
      if (d.dia_sem_aula) { text = `${d.data} (${d.dia_semana}) está marcado como **${d.dia_sem_aula.rotulo.toLowerCase()}**${d.dia_sem_aula.descricao ? ` — ${d.dia_sem_aula.descricao}` : ''}. Não há faltas a contabilizar.`; break; }
      if (!d.chamadas.length) { text = `Não há chamadas registradas em **${d.data}** (${d.dia_semana})${one ? ` para a turma ${one.name}` : ''}.${d.fim_de_semana ? ' É fim de semana.' : ''}${d.turmas_sem_chamada.length ? `\n\nTurmas sem chamada nesse dia: ${d.turmas_sem_chamada.join(', ')}.` : ''}`; break; }
      text = `Em **${d.data}** (${d.dia_semana}) foram registradas ${plural(d.chamadas.length, 'chamada', 'chamadas')}: **${plural(d.total_faltas, 'falta', 'faltas')}** não justificadas e ${plural(d.total_justificadas, 'falta justificada', 'faltas justificadas')}.`;
      if (d.ausentes.length) text += `\n\n**Ausentes:**\n${d.ausentes.slice(0, 40).map((a) => `- ${a.aluno} (${a.turma})${a.tipo === 'Justificada' ? ' — justificada' : ''}`).join('\n')}`;
      if (d.turmas_sem_chamada.length) text += `\n\n⚠️ Turmas ainda sem chamada nesse dia: ${d.turmas_sem_chamada.join(', ')}.`;
      remember({ classId: one ? one.id : ctx.classId });
      break;
    }
    case 'contagem': {
      if (per.from === per.to) { return answer(db, `quem faltou ${D.fmtBR(per.from)} ${classLabel}`, ctx, { ...opts, today }); }
      const r = call('resumo_frequencia', { ...pargs, ...classArg });
      if (r.data.sem_dados) { text = noDataMsg(per, one ? ` na turma ${one.name}` : ''); break; }
      const d = r.data;
      text = `${one ? `Na turma **${one.name}**, em` : 'Em'} **${per.rotulo}** tivemos **${plural(d.faltas_nao_justificadas, 'falta não justificada', 'faltas não justificadas')}** e ${plural(d.faltas_justificadas, 'falta justificada', 'faltas justificadas')}, em ${plural(d.dias_letivos_com_chamada, 'dia letivo com chamada', 'dias letivos com chamada')}.${periodNote}\n\n- Média: **${fmtN(d.media_faltas_por_dia_letivo)} faltas por dia letivo**\n- Frequência: **${fmtP(d.frequencia_pct)}** (${interpretFreq(d.frequencia_pct)})`;
      remember({ classId: one ? one.id : d.turma_com_mais_faltas && d.turma_com_mais_faltas.turma_id });
      break;
    }
    case 'ranking_turmas': {
      const r = call('ranking_turmas', pargs);
      if (r.data.sem_dados) { text = noDataMsg(per); break; }
      const t = r.data.turmas;
      const top = t[0];
      text = top.faltas > 0
        ? `A turma com **mais faltas** em ${per.rotulo} foi **${top.turma}**, com **${plural(top.faltas, 'falta', 'faltas')}** (frequência de ${fmtP(top.frequencia_pct)}).${periodNote}`
        : `Nenhuma turma teve faltas não justificadas em ${per.rotulo}.`;
      if (t.length > 1) text += `\n\n**Ranking:**\n${t.slice(0, 10).map((x) => `${x.posicao}. ${x.turma} — ${plural(x.faltas, 'falta', 'faltas')} · ${fmtP(x.frequencia_pct)}`).join('\n')}`;
      if (t.length > 1 && top.faltas > 0) {
        const media = t.reduce((s, x) => s + x.faltas, 0) / t.length;
        if (top.faltas >= media * 1.5) text += `\n\n📌 A ${top.turma} concentra bem mais faltas que a média das turmas (${fmtN(Math.round(media * 10) / 10)}). Vale investigar as causas.`;
      }
      remember({ classId: top.turma_id });
      break;
    }
    case 'ranking_alunos':
    case 'min_faltas':
    case 'melhor':
    case 'pior': {
      if ((intent === 'melhor' || intent === 'pior') && /turma/.test(q) && !/alun/.test(q)) {
        const r = call('ranking_turmas', { ...pargs, ordem: intent === 'melhor' ? 'melhor_frequencia' : 'mais_faltas' });
        if (r.data.sem_dados) { text = noDataMsg(per); break; }
        let t = r.data.turmas;
        if (intent === 'pior') t = [...t].sort((a, b) => a.frequencia_pct - b.frequencia_pct);
        text = `A turma com **${intent === 'melhor' ? 'melhor' : 'pior'} frequência** em ${per.rotulo} foi **${t[0].turma}**, com **${fmtP(t[0].frequencia_pct)}** (${plural(t[0].faltas, 'falta', 'faltas')}).${periodNote}`;
        if (t.length > 1) text += `\n\n${t.map((x, i) => `${i + 1}. ${x.turma} — ${fmtP(x.frequencia_pct)}`).join('\n')}`;
        remember({ classId: t[0].turma_id });
        break;
      }
      const limite = numberIn(q, new RegExp(`\\b${NUM} (alunos|primeiros|estudantes|maiores|mais)`)) || numberIn(q, new RegExp(`top ${NUM}`)) || (/\b(qual|quem)\b/.test(q) && !/\balun[oa]s\b|\bestudantes\b|\bquais\b/.test(q) ? 1 : 10);
      const args = { ...pargs, ...classArg, limite: Math.min(Math.max(limite, 1), 50) };
      let minF = null;
      if (intent === 'min_faltas') {
        const n = numberIn(q, new RegExp(`(?:mais de|acima de) ${NUM}`));
        const n2 = numberIn(q, new RegExp(`pelo menos ${NUM}`));
        minF = n != null ? n + 1 : n2;
        args.min_faltas = minF; args.limite = 50;
      }
      if (intent === 'melhor') args.ordem = 'melhor_frequencia';
      if (intent === 'pior') args.ordem = 'pior_frequencia';
      const r = call('ranking_alunos', args);
      if (r.data.sem_dados) { text = noDataMsg(per, one ? ` na turma ${one.name}` : ''); break; }
      const l = r.data.alunos;
      const onde = one ? ` da turma **${one.name}**` : '';
      if (!l.length) {
        text = intent === 'min_faltas' ? `Nenhum aluno${onde} teve ${minF} ou mais faltas não justificadas em ${per.rotulo}. 👍` : `Nenhum aluno${onde} teve faltas não justificadas em ${per.rotulo}. 👍`;
        break;
      }
      if (intent === 'min_faltas') {
        text = `**${plural(r.data.total_que_atendem_ao_criterio, 'aluno', 'alunos')}**${onde} tiveram **${minF} ou mais faltas** não justificadas em ${per.rotulo}:${periodNote}\n\n${l.map((x) => `- ${x.aluno} (${x.turma}) — ${plural(x.faltas, 'falta', 'faltas')}, frequência ${fmtP(x.frequencia_pct)}`).join('\n')}`;
      } else if (intent === 'melhor' || intent === 'pior') {
        text = `${intent === 'melhor' ? 'Melhor' : 'Pior'} frequência${onde} em ${per.rotulo}: **${l[0].aluno}** (${l[0].turma}) com **${fmtP(l[0].frequencia_pct)}**.${periodNote}${l.length > 1 ? `\n\n${l.map((x) => `${x.posicao}. ${x.aluno} (${x.turma}) — ${fmtP(x.frequencia_pct)}, ${plural(x.faltas, 'falta', 'faltas')}`).join('\n')}` : ''}`;
        if (intent === 'melhor' && l.filter((x) => x.frequencia_pct === 100).length > 1) text += `\n\n${l.filter((x) => x.frequencia_pct === 100).length} alunos da lista têm 100% de frequência.`;
      } else if (args.limite === 1) {
        text = `O aluno que **mais faltou**${onde} em ${per.rotulo} foi **${l[0].aluno}** (${l[0].turma}), com **${plural(l[0].faltas, 'falta', 'faltas')}** não justificadas${l[0].justificadas ? ` e ${plural(l[0].justificadas, 'justificada', 'justificadas')}` : ''} — frequência de ${fmtP(l[0].frequencia_pct)}.${periodNote}`;
        const empate = l.length > 1 && l[1].faltas === l[0].faltas;
        if (empate) text += '\n\nObs.: há empate em número de faltas; usei a menor frequência como critério de desempate.';
      } else {
        text = `**${l.length === 1 ? 'Aluno' : `Os ${l.length} alunos`} com mais faltas**${onde} — ${per.rotulo}:${periodNote}\n\n${l.map((x) => `${x.posicao}. **${x.aluno}** (${x.turma}) — ${plural(x.faltas, 'falta', 'faltas')}${x.justificadas ? ` + ${x.justificadas} justif.` : ''} · ${fmtP(x.frequencia_pct)}`).join('\n')}`;
      }
      const crit = l.filter((x) => x.frequencia_pct != null && x.frequencia_pct < 75);
      if (crit.length && intent !== 'melhor') text += `\n\n⚠️ ${crit.map((x) => x.aluno).join(', ')} ${crit.length === 1 ? 'está' : 'estão'} abaixo de 75% de frequência no período.`;
      remember({ classId: one ? one.id : ctx.classId, studentId: l[0].aluno_id });
      break;
    }
    case 'aluno': {
      if (!student) {
        text = 'De qual aluno você está falando? Informe o nome (ex.: "relatório individual do aluno João Silva").';
        break;
      }
      const r = call('relatorio_aluno', { aluno_id: student.id, ...pargs });
      const d = r.data;
      if (d.sem_dados) { text = `${noDataMsg(per, ` para ${student.name}`)}`; remember({ studentId: student.id, classId: student.class_id }); break; }
      const asksCount = /quant/.test(q);
      text = asksCount
        ? `**${student.name}** (${student.class_name}) teve **${plural(d.faltas_nao_justificadas, 'falta', 'faltas')}** não justificadas${d.faltas_justificadas ? ` e ${plural(d.faltas_justificadas, 'justificada', 'justificadas')}` : ''} em ${per.rotulo}, em ${plural(d.registros, 'chamada', 'chamadas')}. Frequência: **${fmtP(d.frequencia_pct)}**.${periodNote}`
        : `**Relatório individual — ${student.name}**\nTurma atual: ${student.class_name || '—'} · Situação: ${student.status} · Período: ${per.rotulo}${periodNote}\n\n- Chamadas: **${d.registros}**\n- Presenças: **${d.presencas}**\n- Faltas não justificadas: **${d.faltas_nao_justificadas}**\n- Faltas justificadas: **${d.faltas_justificadas}**\n- Frequência: **${fmtP(d.frequencia_pct)}** — ${interpretFreq(d.frequencia_pct)}\n- Maior sequência de faltas seguidas: **${d.maior_sequencia_de_faltas}**`;
      const obs = [];
      if (d.abaixo_de_75_pct) obs.push('frequência abaixo do mínimo de 75%');
      if (d.maior_sequencia_de_faltas >= 3) obs.push(`${d.maior_sequencia_de_faltas} faltas seguidas`);
      if (d.concentracao_dia_da_semana) obs.push(`concentração de faltas às ${d.concentracao_dia_da_semana.dia}s (${d.concentracao_dia_da_semana.faltas} de ${d.concentracao_dia_da_semana.de})`);
      if (obs.length) text += `\n\n⚠️ **Pontos de atenção:** ${obs.join('; ')}. Recomenda-se contato com a família.`;
      else if (!asksCount) text += '\n\n✅ Nenhum padrão preocupante identificado.';
      remember({ studentId: student.id, classId: student.class_id });
      break;
    }
    case 'media': {
      const r = call('medias_faltas', { ...pargs, ...classArg });
      if (r.data.sem_dados) { text = noDataMsg(per); break; }
      const m = Object.fromEntries(r.data.medias.map((x) => [x.periodo, x]));
      text = `**Médias de faltas não justificadas — ${per.rotulo}**${one ? ` (turma ${one.name})` : ''}${periodNote}\n\nTotal no período: **${plural(r.data.total_faltas, 'falta', 'faltas')}** (+ ${r.data.total_justificadas} justificadas).\n\n`
        + `- **Escola:** ${fmtN(m['Diária'].escola)} por dia · ${fmtN(m.Semanal.escola)} por semana · ${fmtN(m.Mensal.escola)} por mês · ${fmtN(m.Anual.escola)} por ano\n`
        + `- **Por turma:** ${fmtN(m['Diária'].turma)} por dia · ${fmtN(m.Semanal.turma)} por semana · ${fmtN(m.Mensal.turma)} por mês\n`
        + `- **Por aluno:** ${fmtN(m['Diária'].aluno)} por dia · ${fmtN(m.Semanal.aluno)} por semana · ${fmtN(m.Mensal.aluno)} por mês · ${fmtN(m.Anual.aluno)} por ano\n\n`
        + `_Cálculo: considerei apenas os ${m['Diária'].periodos} dias com chamada registrada (fins de semana, feriados e dias sem aula não entram)._`;
      remember();
      break;
    }
    case 'pico_dia':
    case 'pico_mes':
    case 'pico_semana': {
      const ag = intent === 'pico_dia' ? 'dia' : intent === 'pico_mes' ? 'mes' : 'semana';
      const r = call('serie_temporal', { ...pargs, agrupamento: ag, ...classArg });
      if (r.data.sem_dados) { text = noDataMsg(per); break; }
      const mx = r.data.maior_numero_de_faltas;
      const nome = { dia: 'O dia', mes: 'O mês', semana: 'A semana' }[ag];
      text = `${nome} com **maior número de ausências** em ${per.rotulo}${one ? ` (turma ${one.name})` : ''} foi **${mx.periodo}**, com **${plural(mx.faltas, 'falta', 'faltas')}** (índice de faltas de ${fmtP(mx.indice_faltas_pct)}).${periodNote}`;
      const s = r.data.serie;
      if (s.length > 1) {
        const media = s.reduce((a, b) => a + b.faltas, 0) / s.length;
        text += `\n\nMédia no período: ${fmtN(Math.round(media * 10) / 10)} faltas por ${ag === 'mes' ? 'mês' : ag}. Veja a evolução no gráfico abaixo.`;
      }
      remember();
      break;
    }
    case 'comparar': {
      if (classes.length >= 2) {
        const r = call('comparar_turmas', { ...pargs, turma_ids: classIds });
        const t = r.data.turmas;
        if (!t.length) { text = noDataMsg(per, ` para ${classLabel}`); break; }
        // Se a pergunta cita séries (ex.: 7º e 8º ano) agregamos por série também.
        const bySerie = new Map();
        for (const c of classes) {
          const k = c.grade || c.name;
          const row = t.find((x) => x.turma_id === c.id);
          if (!row) continue;
          const g = bySerie.get(k) || { serie: k, faltas: 0, justificadas: 0, presencas: 0 };
          g.faltas += row.faltas; g.justificadas += row.justificadas; g.presencas += row.presencas;
          bySerie.set(k, g);
        }
        const groups = [...bySerie.values()].map((g) => ({ ...g, freq: Math.round(((g.presencas + g.justificadas) / (g.presencas + g.justificadas + g.faltas)) * 1000) / 10 }));
        text = `**Comparação — ${per.rotulo}**${periodNote}\n\n${t.map((x) => `- **${x.turma}**: frequência ${fmtP(x.frequencia_pct)}, ${plural(x.faltas, 'falta', 'faltas')}, ${fmtN(x.media_faltas_por_chamada)} faltas por chamada`).join('\n')}`;
        if (groups.length >= 2 && groups.length < t.length) text += `\n\n**Por série:**\n${groups.map((g) => `- ${g.serie}: frequência ${fmtP(g.freq)}, ${plural(g.faltas, 'falta', 'faltas')}`).join('\n')}`;
        const cmp = groups.length >= 2 && groups.length < t.length ? groups.map((g) => ({ nome: g.serie, f: g.freq })) : t.map((x) => ({ nome: x.turma, f: x.frequencia_pct }));
        cmp.sort((a, b) => b.f - a.f);
        const diff = Math.round((cmp[0].f - cmp[cmp.length - 1].f) * 10) / 10;
        text += `\n\n📊 **${cmp[0].nome}** tem a melhor frequência; a diferença para **${cmp[cmp.length - 1].nome}** é de **${fmtN(diff)} ponto(s) percentual(is)**${diff < 2 ? ', o que indica desempenho muito parecido' : diff >= 5 ? ', uma diferença significativa' : ''}.`;
        if (r.data.turmas_sem_chamada_no_periodo.length) text += `\n\nSem chamadas no período: ${r.data.turmas_sem_chamada_no_periodo.join(', ')}.`;
        remember({ classId: t[0].turma_id });
        break;
      }
      if (/todas as turmas|as turmas|entre turmas/.test(q)) {
        intent = 'ranking_turmas';
        return answer(db, `ranking turmas mais faltas ${per.rotulo}`, ctx, { ...opts, today, forcePeriod: per });
      }
      // Comparação temporal
      let a; let b;
      const p = presets(today);
      if (/semana/.test(q)) { a = p.esta_semana; b = p.semana_passada; }
      else if (/\bmes\b|mensal/.test(q) && !per.explicito) { a = p.este_mes; b = p.mes_passado; }
      else if (/ano/.test(q) && !per.explicito) { a = p.este_ano; b = p.ano_passado; }
      else { a = per; b = previousEquivalent(per); }
      const r = call('comparar_periodos', { a_inicio: a.from, a_fim: a.to, a_rotulo: a.rotulo, b_inicio: b.from, b_fim: b.to, b_rotulo: b.rotulo, ...classArg, ...(student ? { aluno_id: student.id } : {}) });
      const d = r.data;
      if (!d.periodo_a.registros && !d.periodo_b.registros) { text = `Não há chamadas registradas em ${a.rotulo} nem em ${b.rotulo} para comparar.`; break; }
      const line = (x) => (x.registros ? `**${x.rotulo}**: ${plural(x.faltas_nao_justificadas, 'falta', 'faltas')} em ${plural(x.dias_letivos_com_chamada, 'dia', 'dias')} com chamada, frequência **${fmtP(x.frequencia_pct)}**` : `**${x.rotulo}**: sem chamadas registradas`);
      text = `**Comparação de períodos**${one ? ` — turma ${one.name}` : ''}\n\n- ${line(d.periodo_a)}\n- ${line(d.periodo_b)}`;
      if (d.diferenca_frequencia_pp != null) {
        const dp = d.diferenca_frequencia_pp;
        text += `\n\n${Math.abs(dp) < 0.5 ? '➡️ A frequência ficou **praticamente estável**' : dp > 0 ? `📈 A frequência **melhorou ${fmtN(Math.abs(dp))} p.p.**` : `📉 A frequência **piorou ${fmtN(Math.abs(dp))} p.p.**`} em ${d.periodo_a.rotulo} na comparação com ${d.periodo_b.rotulo}.`;
        if (d.periodo_a.dias_letivos_com_chamada !== d.periodo_b.dias_letivos_com_chamada) text += ' Como o número de dias com chamada é diferente, a comparação mais justa é pela frequência (%), não pelo total de faltas.';
      }
      remember();
      break;
    }
    case 'tendencia': {
      let p2 = per;
      if (!per.explicito) p2 = presets(today).ultimos_3_meses;
      const r = call('padroes_faltas', { data_inicio: p2.from, data_fim: p2.to, ...classArg });
      if (r.data.sem_dados) { text = noDataMsg(p2); break; }
      // Mantém apenas o gráfico de tendência
      blocks.splice(0, blocks.length, ...blocks.filter((b) => b.type === 'chart'));
      const t = r.data.tendencia;
      if (!t.suficiente) { text = `Há poucos pontos de dados em ${p2.rotulo} (${t.pontos} ${t.agrupamento === 'mes' ? 'mês(es)' : 'semana(s)'} com chamada) para avaliar tendência com segurança. Frequência no período: **${fmtP(r.data.frequencia_escola_pct)}**.`; remember(); break; }
      const verb = t.direcao === 'estável' ? '➡️ A frequência está **estável**' : t.direcao === 'aumento das faltas' ? '📉 A frequência **piorou** — há **tendência de aumento das faltas**' : '📈 A frequência **melhorou** — há **tendência de redução das faltas**';
      text = `${verb} em ${p2.rotulo}${one ? ` na turma ${one.name}` : ''}.\n\n- Início: ${t.inicio.periodo} — índice de faltas de ${fmtP(t.inicio.indice_faltas_pct)}\n- Fim: ${t.fim.periodo} — índice de faltas de ${fmtP(t.fim.indice_faltas_pct)}\n- Variação estimada pela tendência linear: **${t.variacao_pp_no_periodo > 0 ? '+' : ''}${fmtN(t.variacao_pp_no_periodo)} p.p.** no índice de faltas\n\n_Análise feita por ${t.agrupamento === 'mes' ? 'mês' : 'semana'} com base em ${t.pontos} períodos com chamada._`;
      ctx.period = { rotulo: p2.rotulo, from: p2.from, to: p2.to };
      break;
    }
    case 'padroes': {
      const r = call('padroes_faltas', { ...pargs, ...classArg });
      if (r.data.sem_dados) { text = noDataMsg(per); break; }
      const d = r.data;
      const wantsClasses = /turma/.test(q) && !/alun/.test(q);
      text = `**Análise de padrões de faltas — ${per.rotulo}**${one ? ` (turma ${one.name})` : ''}${periodNote}\n\nFrequência geral: **${fmtP(d.frequencia_escola_pct)}** · índice de faltas: ${fmtP(d.indice_faltas_escola_pct)}.\n\n`;
      if (d.turmas_que_precisam_de_atencao.length) text += `**Turmas que precisam de atenção:**\n${d.turmas_que_precisam_de_atencao.map((t) => `- **${t.turma}** — frequência ${fmtP(t.frequencia_pct)}, ${plural(t.faltas, 'falta', 'faltas')} — ${t.motivo}`).join('\n')}\n\n`;
      else text += '✅ Nenhuma turma se destaca negativamente em relação à média da escola.\n\n';
      if (!wantsClasses) {
        if (d.alunos_em_alerta.length) text += `**Alunos com padrão recorrente de faltas (${d.total_alunos_em_alerta}):**\n${d.alunos_em_alerta.slice(0, 10).map((x) => `- **${x.aluno}** (${x.turma}): ${x.motivos}`).join('\n')}${d.total_alunos_em_alerta > 10 ? `\n- … e mais ${d.total_alunos_em_alerta - 10} (veja a tabela)` : ''}\n\n`;
        else text += '✅ Nenhum aluno com padrão recorrente de faltas.\n\n';
      }
      if (d.tendencia.suficiente) text += `Tendência no período: **${d.tendencia.direcao}** (${d.tendencia.variacao_pp_no_periodo > 0 ? '+' : ''}${fmtN(d.tendencia.variacao_pp_no_periodo)} p.p. no índice de faltas).`;
      text += '\n\n_Critérios: frequência abaixo de 75% (mínimo da LDB), 3+ faltas seguidas, ou metade ou mais das faltas no mesmo dia da semana._';
      remember({ classId: d.turmas_que_precisam_de_atencao[0] ? d.turmas_que_precisam_de_atencao[0].turma_id : ctx.classId });
      break;
    }
    case 'analise': {
      const r = call('resumo_frequencia', { ...pargs, ...classArg });
      if (r.data.sem_dados) { text = noDataMsg(per); break; }
      const d = r.data;
      const prev = previousEquivalent(per);
      const rc = runTool(db, 'comparar_periodos', { a_inicio: per.from, a_fim: per.to, a_rotulo: per.rotulo, b_inicio: prev.from, b_fim: prev.to, b_rotulo: prev.rotulo, ...classArg }, { pseudo: false });
      used.push({ name: 'comparar_periodos', ok: rc.ok });
      const rt = call('ranking_turmas', pargs);
      const ra = call('ranking_alunos', { ...pargs, ...classArg, limite: 10 });
      const rp = runTool(db, 'padroes_faltas', { ...pargs, ...classArg }, { pseudo: false });
      used.push({ name: 'padroes_faltas', ok: rp.ok });
      const rs = call('serie_temporal', { ...pargs, ...classArg, agrupamento: D.diffDays(per.from, per.to) > 62 ? 'mes' : D.diffDays(per.from, per.to) > 14 ? 'semana' : 'dia' });
      text = `**Análise da frequência escolar — ${per.rotulo}**${one ? ` (turma ${one.name})` : ''}${periodNote}\n\n**Indicadores**\n- Alunos ativos cadastrados: **${d.alunos_ativos_cadastrados}** em ${plural(d.turmas_ativas, 'turma', 'turmas')}\n- Dias letivos com chamada: **${d.dias_letivos_com_chamada}** (${plural(d.chamadas, 'chamada', 'chamadas')})\n- Presenças: **${d.presencas}**\n- Faltas não justificadas: **${d.faltas_nao_justificadas}** · justificadas: **${d.faltas_justificadas}**\n- Frequência: **${fmtP(d.frequencia_pct)}** · média de ${fmtN(d.media_faltas_por_dia_letivo)} faltas por dia letivo\n`;
      if (d.turma_com_mais_faltas) text += `- Turma com mais faltas: **${d.turma_com_mais_faltas.turma}** (${plural(d.turma_com_mais_faltas.faltas, 'falta', 'faltas')}, ${fmtP(d.turma_com_mais_faltas.frequencia_pct)})\n`;
      if (d.top5_alunos_mais_faltas.length) text += `- Alunos com mais ausências: ${d.top5_alunos_mais_faltas.map((x) => `${x.aluno} (${x.faltas})`).join(', ')}\n`;
      const cp = rc.ok ? rc.data : null;
      if (cp && cp.periodo_b.registros) {
        const dp = cp.diferenca_frequencia_pp;
        text += `\n**Comparação com ${cp.periodo_b.rotulo}:** frequência de ${fmtP(cp.periodo_b.frequencia_pct)} → ${fmtP(cp.periodo_a.frequencia_pct)} (${dp > 0 ? '+' : ''}${fmtN(dp)} p.p.). ${Math.abs(dp) < 0.5 ? 'Situação estável.' : dp > 0 ? 'Houve **melhora**.' : 'Houve **piora** — merece atenção.'}\n`;
      } else text += `\n_Sem dados de ${prev.rotulo} para comparação._\n`;
      text += `\n**Interpretação**\nA escola apresenta ${interpretFreq(d.frequencia_pct)} no período.`;
      if (rp.ok && !rp.data.sem_dados) {
        const pd = rp.data;
        if (pd.turmas_que_precisam_de_atencao.length) text += pd.turmas_que_precisam_de_atencao.length === 1 ? ` A turma **${pd.turmas_que_precisam_de_atencao[0].turma}** está acima da média de faltas da escola.` : ` As turmas **${pd.turmas_que_precisam_de_atencao.map((t) => t.turma).join(', ')}** estão acima da média de faltas da escola.`;
        if (pd.total_alunos_em_alerta) text += ` **${plural(pd.total_alunos_em_alerta, 'aluno apresenta', 'alunos apresentam')}** padrão recorrente de faltas (${pd.alunos_em_alerta.slice(0, 5).map((x) => x.aluno).join(', ')}${pd.total_alunos_em_alerta > 5 ? '…' : ''}).`;
        if (pd.tendencia.suficiente) text += ` Tendência: **${pd.tendencia.direcao}**.`;
        const pts = [];
        if (pd.total_alunos_em_alerta) pts.push('contatar as famílias dos alunos em alerta');
        if (pd.turmas_que_precisam_de_atencao.length) pts.push('conversar com os professores das turmas destacadas');
        if (d.faltas_justificadas > d.faltas_nao_justificadas) pts.push('verificar o volume elevado de justificativas');
        if (pts.length) text += `\n\n**Sugestões:** ${pts.join('; ')}.`;
      }
      // tabelas/gráficos: resumo, turmas, alunos, série
      void rt; void ra; void rs;
      remember({ classId: d.turma_com_mais_faltas ? d.turma_com_mais_faltas.turma_id : ctx.classId });
      break;
    }
    default: {
      const r = call('resumo_frequencia', { ...pargs, ...classArg });
      if (r.data.sem_dados) { text = noDataMsg(per, one ? ` na turma ${one.name}` : ''); break; }
      const d = r.data;
      text = `**Frequência${one ? ` da turma ${one.name}` : ' da escola'} — ${per.rotulo}**${periodNote}\n\n- Frequência: **${fmtP(d.frequencia_pct)}** — ${interpretFreq(d.frequencia_pct)}\n- Presenças: **${d.presencas}** · Faltas: **${d.faltas_nao_justificadas}** · Justificadas: **${d.faltas_justificadas}**\n- Dias letivos com chamada: ${d.dias_letivos_com_chamada}`;
      if (!one && d.turma_com_mais_faltas) text += `\n- Turma com mais faltas: **${d.turma_com_mais_faltas.turma}** (${d.turma_com_mais_faltas.faltas})`;
      if (d.top5_alunos_mais_faltas.length) text += `\n- Aluno com mais faltas: **${d.top5_alunos_mais_faltas[0].aluno}** (${d.top5_alunos_mais_faltas[0].faltas})`;
      remember({ classId: one ? one.id : (d.turma_com_mais_faltas && d.turma_com_mais_faltas.turma_id) || ctx.classId });
    }
  }
  return { text, blocks, context: ctx, tools: used, periodo: per };
}

module.exports = { answer, parsePeriod, detectIntent, findClasses, findStudents, norm };

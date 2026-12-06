/* Calendário escolar anual. */
import { api } from '../api.js';
import { state, can, navigate } from '../app.js';
import { h, icon, toast, confirmar, formModal, table, fmtDate, fmtPct, MESES, DIAS, EVENT_LABEL, daysInMonth, weekday, addDays } from '../ui.js';

const NON_SCHOOL = ['feriado', 'ferias', 'recesso', 'sem_aula'];

export async function render(root, { params }) {
  const editable = can('calendario');
  let year = Number(params.get('ano') || state.hoje.slice(0, 4));
  let month = Number(params.get('mes') || state.hoje.slice(5, 7));
  let selected = params.get('data') || state.hoje;
  let cal = null;

  const head = h('div', { class: 'cal-topo' });
  const months = h('div', { class: 'cal-meses' });
  const grid = h('div', { class: 'cal-grade' });
  const side = h('div');
  const yearBox = h('div');
  const eventsBox = h('div');
  root.append(
    h('div', { class: 'cal-layout' },
      h('section', { class: 'card' }, head, months, grid, legend()),
      h('div', { class: 'grade' }, side, yearBox)),
    h('div', { class: 'secao', style: { marginTop: '16px' } }, eventsBox));

  function legend() {
    const it = (cls, l) => h('span', {}, h('i', { class: cls }), l);
    return h('div', { class: 'legenda' },
      it('tag-chamada', 'Com chamada'), it('tag-semchamada', 'Dia letivo sem chamada'), it('tag-feriado', 'Feriado'),
      it('tag-ferias', 'Férias'), it('tag-recesso', 'Recesso / sem aula'), it('tag-evento', 'Evento'),
      h('span', {}, h('i', { style: { boxShadow: 'inset 0 0 0 2px #257de0' } }), 'Hoje'));
  }

  async function load() {
    try { cal = await api.get('/api/calendario', { ano: year }); } catch (e) { root.replaceChildren(h('div', { class: 'aviso aviso-erro' }, icon('alerta'), e.message)); return; }
    draw();
  }

  function eventsOn(d) { return cal.eventos.filter((e) => e.start_date <= d && e.end_date >= d); }
  function dayData(d) { return cal.dias.find((x) => x.date === d); }
  function inSchoolYear(d) {
    const sy = cal.anoLetivo;
    if (!sy.start_date && !sy.end_date) return null;
    return (!sy.start_date || d >= sy.start_date) && (!sy.end_date || d <= sy.end_date);
  }

  function draw() {
    head.replaceChildren(
      h('button', { class: 'btn-icone', 'aria-label': 'Ano anterior', title: 'Ano anterior', onclick: () => { year -= 1; load(); } }, icon('esquerda'), icon('esquerda')),
      h('button', { class: 'btn-icone', 'aria-label': 'Mês anterior', title: 'Mês anterior', onclick: () => { month -= 1; if (month < 1) { month = 12; year -= 1; load(); } else draw(); } }, icon('esquerda')),
      h('h2', {}, `${MESES[month - 1]} de ${year}`),
      h('button', { class: 'btn-icone', 'aria-label': 'Próximo mês', title: 'Próximo mês', onclick: () => { month += 1; if (month > 12) { month = 1; year += 1; load(); } else draw(); } }, icon('direita')),
      h('button', { class: 'btn-icone', 'aria-label': 'Próximo ano', title: 'Próximo ano', onclick: () => { year += 1; load(); } }, icon('direita'), icon('direita')),
      h('button', { class: 'btn btn-sec btn-peq', onclick: () => { year = Number(state.hoje.slice(0, 4)); month = Number(state.hoje.slice(5, 7)); selected = state.hoje; load(); } }, 'Hoje'),
      Number(state.hoje.slice(5, 7)) >= 11 && year === Number(state.hoje.slice(0, 4))
        ? h('button', { class: 'btn btn-primario btn-peq', onclick: () => { year += 1; month = 1; selected = `${year}-01-01`; load(); } }, `Preparar ${Number(state.hoje.slice(0, 4)) + 1}`) : null);
    months.replaceChildren(...MESES.map((m, i) => h('button', { class: i + 1 === month ? 'ativo' : '', onclick: () => { month = i + 1; draw(); } }, m.slice(0, 3))));

    const first = `${year}-${String(month).padStart(2, '0')}-01`;
    const offset = (weekday(first) + 6) % 7; // semana começa na segunda
    const cells = [...['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'].map((d) => h('div', { class: 'cal-cab' }, d))];
    for (let i = 0; i < offset; i++) cells.push(h('div', { class: 'cal-dia fora' }));
    for (let day = 1; day <= daysInMonth(year, month); day++) {
      const d = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const wd = weekday(d);
      const evs = eventsOn(d);
      const off = evs.find((e) => NON_SCHOOL.includes(e.type));
      const dd = dayData(d);
      const sy = inSchoolYear(d);
      const cls = ['cal-dia'];
      if (wd === 0 || wd === 6) cls.push('fds');
      if (d === state.hoje) cls.push('hoje');
      if (d === selected) cls.push('sel');
      if (off) cls.push(off.type);
      if (sy === false) cls.push('foraletivo');
      if (dd) cls.push('tem-chamada');
      const tags = [];
      for (const e of evs) tags.push(h('span', { class: `cal-tag tag-${e.type}`, title: e.description }, e.description || EVENT_LABEL[e.type]));
      if (dd) tags.push(h('span', { class: 'cal-tag tag-chamada', title: `${dd.chamadas} chamada(s), ${dd.A} falta(s), ${dd.J} justificada(s)` }, `✓ ${dd.A} falta${dd.A === 1 ? '' : 's'}`));
      else if (!off && wd !== 0 && wd !== 6 && d <= state.hoje && sy !== false && (sy === true || cal.dias.length)) tags.push(h('span', { class: 'cal-tag tag-semchamada', title: 'Dia letivo sem chamada registrada' }, 'Sem chamada'));
      if (sy && cal.anoLetivo.start_date === d) tags.unshift(h('span', { class: 'cal-tag tag-letivo', title: 'Início do ano letivo' }, 'Início das aulas'));
      if (sy && cal.anoLetivo.end_date === d) tags.unshift(h('span', { class: 'cal-tag tag-letivo', title: 'Encerramento do ano letivo' }, 'Fim das aulas'));
      cells.push(h('button', { class: cls.join(' '), type: 'button', 'aria-label': `${day} de ${MESES[month - 1]}${off ? `, ${EVENT_LABEL[off.type]}` : ''}${dd ? `, ${dd.chamadas} chamadas` : ''}`, 'aria-pressed': d === selected ? 'true' : 'false', onclick: () => { selected = d; draw(); } },
        h('span', { class: 'n' }, day), ...tags));
    }
    grid.replaceChildren(...cells);
    drawSide();
    drawYear();
    drawEvents();
  }

  async function drawSide() {
    const d = selected;
    side.replaceChildren(h('section', { class: 'card' }, h('div', { class: 'carregando' }, 'Carregando dia…')));
    let info;
    try { info = await api.get('/api/dia', { data: d }); } catch (e) { side.replaceChildren(h('section', { class: 'card' }, e.message)); return; }
    if (selected !== d) return;
    const i = info.info;
    const card = h('section', { class: 'card' },
      h('div', { class: 'card-topo' }, h('h3', {}, `${fmtDate(d)} · ${i.diaSemana}`)),
      i.semAula ? h('div', { class: 'aviso aviso-info' }, icon('calendario'), `${i.semAula.rotulo}${i.semAula.descricao ? `: ${i.semAula.descricao}` : ''}. Não gera faltas.`) : null,
      !i.semAula && i.foraDoAnoLetivo ? h('div', { class: 'aviso aviso-alerta' }, icon('info'), 'Fora do período do ano letivo cadastrado.') : null,
      info.eventos.length ? h('div', { class: 'secao' }, h('h4', {}, 'Datas marcadas'), h('ul', {}, info.eventos.map((e) => h('li', {}, `${EVENT_LABEL[e.type]}${e.description ? ` — ${e.description}` : ''} (${fmtDate(e.start_date)}${e.end_date !== e.start_date ? ` a ${fmtDate(e.end_date)}` : ''}) `,
        editable ? h('button', { class: 'btn-link', onclick: () => eventForm(e) }, 'editar') : null)))) : null,
      h('h4', {}, `Chamadas realizadas (${info.chamadas.length})`),
      info.chamadas.length ? table([
        { key: 'turma', label: 'Turma' }, { key: 'P', label: 'Pres.', align: 'right' }, { key: 'A', label: 'Faltas', align: 'right' },
        { key: 'J', label: 'Just.', align: 'right' }, { key: 'frequencia', label: 'Freq.', align: 'right', format: 'pct' },
      ], info.chamadas, { compact: true, onRow: (r) => navigate(`chamada?turma=${r.class_id}&data=${d}`) }) : h('p', { class: 'muted' }, 'Nenhuma chamada registrada neste dia.'),
      info.resumo.total ? h('p', {}, h('strong', {}, `Total: ${info.resumo.A} falta(s), ${info.resumo.J} justificada(s) — frequência ${fmtPct(info.resumo.frequencia)}`)) : null,
      info.ausentes.length ? h('details', {}, h('summary', { style: { cursor: 'pointer' } }, `Ver ausentes (${info.ausentes.length})`), h('ul', {}, info.ausentes.map((a) => h('li', {}, `${a.aluno} (${a.turma})${a.status === 'J' ? ' — justificada' : ''}`)))) : null,
      !i.semAula && info.pendentes.length && d <= state.hoje ? h('p', { class: 'muted' }, `Turmas sem chamada: ${info.pendentes.map((p) => p.name).join(', ')}`) : null,
      h('div', { class: 'acoes-linha', style: { justifyContent: 'flex-start', flexWrap: 'wrap', gap: '8px', marginTop: '12px' } },
        editable ? h('button', { class: 'btn btn-sec btn-peq', onclick: () => eventForm(null, d) }, icon('mais'), 'Marcar data (feriado, férias…)') : null,
        can('chamada') && !i.semAula && !i.futuro ? h('button', { class: 'btn btn-primario btn-peq', onclick: () => navigate(`chamada?data=${d}`) }, icon('chamada'), 'Fazer chamada') : null));
    side.replaceChildren(card);
  }

  function drawYear() {
    const sy = cal.anoLetivo;
    const ini = h('input', { type: 'date', value: sy.start_date || '', min: `${year}-01-01`, max: `${year}-12-31`, disabled: !editable, 'aria-label': 'Início do ano letivo' });
    const fim = h('input', { type: 'date', value: sy.end_date || '', min: `${year}-01-01`, max: `${year}-12-31`, disabled: !editable, 'aria-label': 'Encerramento do ano letivo' });
    yearBox.replaceChildren(h('section', { class: 'card' },
      h('div', { class: 'card-topo' }, h('h3', {}, `Ano letivo ${year}`)),
      h('div', { class: 'form' },
        h('label', { class: 'campo' }, h('span', {}, 'Início das aulas'), ini),
        h('label', { class: 'campo' }, h('span', {}, 'Encerramento'), fim),
        editable ? h('button', { class: 'btn btn-primario', onclick: async () => {
          try { await api.put(`/api/ano-letivo/${year}`, { start_date: ini.value, end_date: fim.value }); toast('Ano letivo salvo.'); await load(); } catch (e) { toast(e.message, 'erro'); }
        } }, 'Salvar ano letivo') : null),
      h('p', { class: 'muted', style: { fontSize: '.82rem' } }, 'Você pode cadastrar feriados, férias e o ano letivo a partir de 1º de janeiro, mesmo antes do início das aulas.')));
  }

  function drawEvents() {
    eventsBox.replaceChildren(h('section', { class: 'card' },
      h('div', { class: 'card-topo' }, h('h3', {}, `Feriados, férias, recessos e eventos de ${year}`),
        editable ? h('button', { class: 'btn btn-primario btn-peq', onclick: () => eventForm(null, selected) }, icon('mais'), 'Nova data') : null),
      table([
        { key: 'start_date', label: 'Início', format: 'date' }, { key: 'end_date', label: 'Fim', format: 'date' },
        { key: 'type', label: 'Tipo', format: (v) => h('span', { class: `cal-tag tag-${v}` }, EVENT_LABEL[v]) },
        { key: 'description', label: 'Descrição' },
        { key: 'id', label: '', sortable: false, format: (v, e) => (editable ? h('div', { class: 'acoes-linha' },
          h('button', { class: 'btn-icone', title: 'Editar', 'aria-label': 'Editar', onclick: () => eventForm(e) }, icon('editar')),
          h('button', { class: 'btn-icone', title: 'Excluir', 'aria-label': 'Excluir', onclick: () => deleteEvent(e) }, icon('lixo'))) : '') },
      ], cal.eventos, { empty: 'Nenhuma data cadastrada neste ano.' })));
  }

  function eventForm(e, date) {
    formModal({
      title: e ? 'Editar data do calendário' : 'Marcar data no calendário',
      fields: [
        { name: 'type', label: 'Tipo', type: 'select', required: true, value: e ? e.type : 'feriado', options: Object.entries(EVENT_LABEL).map(([value, label]) => ({ value, label: value === 'evento' ? 'Evento (não suspende aulas)' : label })) },
        { name: 'start_date', label: 'Data inicial', type: 'date', required: true, value: e ? e.start_date : date },
        { name: 'end_date', label: 'Data final', type: 'date', required: true, value: e ? e.end_date : date, hint: 'Para um único dia, repita a data inicial.' },
        { name: 'description', label: 'Descrição', value: e ? e.description : '', placeholder: 'Ex.: Carnaval, Férias de julho, Conselho de classe' },
      ],
      onSubmit: async (d) => {
        const r = e ? await api.put(`/api/calendario/eventos/${e.id}`, d) : await api.post('/api/calendario/eventos', d);
        toast('Calendário atualizado.');
        if (r.chamadasAfetadas) toast(`Atenção: ${r.chamadasAfetadas} chamada(s) já registrada(s) neste período deixarão de contar nas estatísticas.`, 'info', 7000);
        year = Number(d.start_date.slice(0, 4)); month = Number(d.start_date.slice(5, 7)); selected = d.start_date;
        await load();
      },
    });
  }

  async function deleteEvent(e) {
    const ok = await confirmar({ title: 'Excluir data', message: `Excluir “${EVENT_LABEL[e.type]}${e.description ? ` — ${e.description}` : ''}” (${fmtDate(e.start_date)}${e.end_date !== e.start_date ? ` a ${fmtDate(e.end_date)}` : ''})?`, confirmText: 'Excluir', danger: true });
    if (!ok) return;
    try { await api.del(`/api/calendario/eventos/${e.id}`); toast('Data excluída.'); await load(); } catch (err) { toast(err.message, 'erro'); }
  }

  void addDays; void DIAS;
  await load();
}

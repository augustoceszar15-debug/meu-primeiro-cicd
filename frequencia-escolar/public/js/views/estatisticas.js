/* Estatísticas e médias. */
import { api } from '../api.js';
import { periodPicker, classSelect, shiftSelect } from '../app.js';
import { h, icon, table, fmtNum, fmtPct, chartCard, chart, barDataset, lineDataset, CORES, destroyCharts } from '../ui.js';

const N = (v) => fmtNum(v, 2);

export async function render(root) {
  const turma = classSelect({ includeArchived: true });
  const turno = shiftSelect();
  const body = h('div');
  let current;
  const picker = periodPicker((f) => { current = f; load(); }, { default: 'ano' });
  [turma, turno].forEach((x) => x.addEventListener('change', load));
  root.append(h('div', { class: 'filtros' }, picker.el, h('span', { class: 'espaco' }), turma, turno), body);

  async function load() {
    const r = current.range;
    body.replaceChildren(h('div', { class: 'carregando' }, 'Calculando estatísticas…'));
    let d;
    try { d = await api.get('/api/estatisticas', { from: r.from, to: r.to, classId: turma.value, shift: turno.value }); } catch (e) { body.replaceChildren(h('div', { class: 'aviso aviso-erro' }, icon('alerta'), e.message)); return; }
    destroyCharts();
    const s = d.resumo; const m = d.medias;
    if (!s.total) { body.replaceChildren(h('div', { class: 'card vazio' }, `Não há chamadas registradas em ${r.label} com os filtros escolhidos.`)); return; }

    const mediaRows = [['dia', 'Diária'], ['semana', 'Semanal'], ['mes', 'Mensal'], ['ano', 'Anual']].map(([k, l]) => ({ tipo: l, ...m[k] }));
    const mediasTbl = table([
      { key: 'tipo', label: 'Média de faltas' },
      { key: 'aluno', label: 'Por aluno', align: 'right', format: N },
      { key: 'turma', label: 'Por turma', align: 'right', format: N },
      { key: 'escola', label: 'Escola (geral)', align: 'right', format: N },
      { key: 'periodos', label: 'Períodos com chamada', align: 'right' },
    ], mediaRows, { compact: true });

    body.replaceChildren(
      h('div', { class: 'aviso aviso-info' }, icon('info'), h('div', {}, h('strong', {}, `Período: ${r.label}. `),
        'As médias consideram somente os dias com chamada registrada (fins de semana, feriados, férias, recessos e dias sem chamada não entram). “Faltas” = faltas não justificadas; justificadas são mostradas à parte.')),
      h('div', { class: 'kpis' },
        kpi('Total acumulado de faltas', fmtNum(s.A), 'ausente', 'laranja'),
        kpi('Total de faltas justificadas', fmtNum(s.J), 'info', 'teal'),
        kpi('Total acumulado de presenças', fmtNum(s.P), 'presente', 'verde'),
        kpi('Frequência geral', fmtPct(s.frequencia), 'check', 'verde'),
        kpi('Dias letivos com chamada', fmtNum(s.diasComChamada), 'calendario'),
        kpi('Média de faltas por dia (escola)', N(m.dia.escola), 'estatisticas', 'amarelo')),
      h('section', { class: 'card secao' },
        h('div', { class: 'card-topo' }, h('h3', {}, 'Médias de faltas: por aluno × por turma × escola')),
        mediasTbl,
        h('div', { class: 'muted', style: { fontSize: '.84rem', marginTop: '10px' } },
          h('p', {}, h('strong', {}, 'Por aluno: '), 'total de faltas ÷ (nº de alunos × nº de dias/semanas/meses/anos em que cada aluno teve chamada). Ex.: 0,05 por dia = em média um aluno falta 1 dia a cada 20.'),
          h('p', {}, h('strong', {}, 'Por turma: '), 'total de faltas ÷ (nº de turmas × nº de períodos em que cada turma teve chamada).'),
          h('p', {}, h('strong', {}, 'Escola: '), 'total de faltas ÷ nº de períodos com chamada na escola. A quantidade total de faltas aparece nos cartões acima.'))),
      h('div', { class: 'grade grade-2 secao' },
        chartCard('Frequência e faltas por mês', (c) => chart(c, { type: 'bar', data: { labels: d.porMes.map((x) => x.rotulo), datasets: [barDataset('Faltas', d.porMes.map((x) => x.A), CORES.falta), barDataset('Justificadas', d.porMes.map((x) => x.J), CORES.justificada)] } }),
          { columns: [{ key: 'rotulo', label: 'Mês' }, { key: 'diasComChamada', label: 'Dias', align: 'right' }, { key: 'P', label: 'Presenças', align: 'right' }, { key: 'A', label: 'Faltas', align: 'right' }, { key: 'J', label: 'Justif.', align: 'right' }, { key: 'frequencia', label: 'Freq.', align: 'right', format: 'pct' }], rows: d.porMes }),
        d.porSemana.length > 1
          ? chartCard('Média de faltas por dia letivo (semanal)', (c) => chart(c, { type: 'line', data: { labels: d.porSemana.map((x) => x.rotulo.replace('Semana de ', '')), datasets: [lineDataset('Faltas por dia letivo', d.porSemana.map((x) => (x.diasComChamada ? Math.round((x.A / x.diasComChamada) * 100) / 100 : null)), CORES.falta)] }, options: { scales: { y: { ticks: { precision: 1 } } } } }),
            { columns: [{ key: 'rotulo', label: 'Semana' }, { key: 'diasComChamada', label: 'Dias', align: 'right' }, { key: 'A', label: 'Faltas', align: 'right' }, { key: 'frequencia', label: 'Freq.', align: 'right', format: 'pct' }], rows: d.porSemana })
          : chartCard('Faltas por dia da semana', (c) => chart(c, { type: 'bar', data: { labels: d.porDiaSemana.map((x) => x.dia), datasets: [barDataset('Faltas', d.porDiaSemana.map((x) => x.A), CORES.falta)] } })),
        chartCard('Faltas por dia da semana', (c) => chart(c, { type: 'bar', data: { labels: d.porDiaSemana.map((x) => x.dia), datasets: [barDataset('Faltas', d.porDiaSemana.map((x) => x.A), CORES.falta), barDataset('Justificadas', d.porDiaSemana.map((x) => x.J), CORES.justificada)] } }),
          { columns: [{ key: 'dia', label: 'Dia' }, { key: 'A', label: 'Faltas', align: 'right' }, { key: 'J', label: 'Justif.', align: 'right' }, { key: 'frequencia', label: 'Freq.', align: 'right', format: 'pct' }], rows: d.porDiaSemana }),
        chartCard('Frequência por turma (%)', (c) => chart(c, { type: 'bar', data: { labels: d.porTurma.map((x) => x.nome), datasets: [barDataset('Frequência %', d.porTurma.map((x) => x.frequencia), CORES.presenca)] }, options: { plugins: { legend: { display: false } }, scales: { y: { beginAtZero: false, suggestedMin: Math.max(0, Math.min(...d.porTurma.map((x) => x.frequencia || 100)) - 5), max: 100 } } } }))),
      h('section', { class: 'card secao' }, h('div', { class: 'card-topo' }, h('h3', {}, 'Frequência de cada turma')), table([
        { key: 'nome', label: 'Turma' }, { key: 'turno', label: 'Turno' }, { key: 'chamadas', label: 'Chamadas', align: 'right' },
        { key: 'P', label: 'Presenças', align: 'right' }, { key: 'A', label: 'Faltas', align: 'right' }, { key: 'J', label: 'Justificadas', align: 'right' },
        { key: 'mediaFaltasPorChamada', label: 'Faltas/dia (média)', align: 'right', format: N },
        { key: 'frequencia', label: 'Frequência', align: 'right', format: 'pct' },
      ], d.porTurma)),
      h('section', { class: 'card' }, h('div', { class: 'card-topo' }, h('h3', {}, 'Frequência de cada aluno')), table([
        { key: 'nome', label: 'Aluno' }, { key: 'turma', label: 'Turma' }, { key: 'total', label: 'Chamadas', align: 'right' },
        { key: 'P', label: 'Presenças', align: 'right' }, { key: 'A', label: 'Faltas', align: 'right' }, { key: 'J', label: 'Justificadas', align: 'right' },
        { key: 'indiceFaltas', label: 'Faltas/dia (média)', align: 'right', format: (v) => (v == null ? '—' : fmtNum(v / 100, 3)) },
        { key: 'frequencia', label: 'Frequência', align: 'right', format: (v) => h('span', { class: v != null && v < 75 ? 'selo selo-A' : '' }, fmtPct(v)) },
      ], d.porAluno, { maxRows: 300 })));
  }
  picker.emit();
}

function kpi(label, value, ico, cor = '') {
  return h('div', { class: `kpi ${cor}` }, icon(ico), h('div', {}, h('div', { class: 'kpi-rotulo' }, label), h('div', { class: 'kpi-valor' }, value)));
}

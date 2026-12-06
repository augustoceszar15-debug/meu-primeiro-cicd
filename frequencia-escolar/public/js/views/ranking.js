/* Ranking de faltas — alunos e turmas, por dia/semana/mês/ano/período. */
import { api } from '../api.js';
import { periodPicker, classSelect, shiftSelect } from '../app.js';
import { h, icon, table, fmtPct, chartCard, chart, barDataset, CORES, destroyCharts } from '../ui.js';

const pos = (i) => h('span', { class: `posicao ${i < 3 ? `p${i + 1}` : ''}` }, i + 1);

export async function render(root, { params }) {
  const turma = classSelect({ value: params.get('turma') || '', includeArchived: true });
  const turno = shiftSelect();
  const aluno = h('input', { type: 'search', placeholder: 'Filtrar por aluno…', 'aria-label': 'Filtrar por aluno' });
  const zeros = h('input', { type: 'checkbox', id: 'rk-zeros' });
  const limite = h('select', { 'aria-label': 'Quantidade exibida' }, [10, 20, 50, 100, 1000].map((n) => h('option', { value: n, selected: n === 20 }, n === 1000 ? 'Todos' : `Top ${n}`)));
  const body = h('div');
  let current;
  const picker = periodPicker((f) => { current = f; load(); }, { default: 'mes' });
  let deb;
  aluno.addEventListener('input', () => { clearTimeout(deb); deb = setTimeout(load, 300); });
  [turma, turno, limite, zeros].forEach((x) => x.addEventListener('change', load));
  root.append(h('div', { class: 'filtros' }, picker.el, h('span', { class: 'espaco' }), turma, turno, aluno, limite,
    h('label', { class: 'periodo', for: 'rk-zeros' }, zeros, 'Incluir alunos sem faltas')), body);

  async function load() {
    const r = current.range;
    body.replaceChildren(h('div', { class: 'carregando' }, 'Calculando ranking…'));
    let d;
    try { d = await api.get('/api/ranking', { from: r.from, to: r.to, classId: turma.value, shift: turno.value, aluno: aluno.value }); } catch (e) { body.replaceChildren(h('div', { class: 'aviso aviso-erro' }, icon('alerta'), e.message)); return; }
    destroyCharts();
    const n = Number(limite.value);
    const alunos = (zeros.checked ? d.alunos : d.alunos.filter((a) => a.A > 0)).slice(0, n);
    const turmas = d.turmas.slice(0, n);
    const maxA = Math.max(1, ...alunos.map((a) => a.A));
    const maxT = Math.max(1, ...turmas.map((t) => t.A));
    const info = h('div', { class: 'aviso aviso-info' }, icon('info'), h('div', {},
      h('strong', {}, `Período: ${r.label}. `), `${d.resumo.diasComChamada} dia(s) letivo(s) com chamada · ${d.resumo.A} falta(s) não justificada(s) · ${d.resumo.J} justificada(s). `,
      'Ordem: mais faltas não justificadas primeiro; em caso de empate, menor frequência.'));
    if (!d.resumo.total) { body.replaceChildren(info, h('div', { class: 'card vazio' }, 'Não há chamadas registradas neste período com os filtros escolhidos.')); return; }

    const colsAlunos = [
      { key: '_pos', label: '#', sortable: false, format: (v, row) => pos(alunos.indexOf(row)) },
      { key: 'nome', label: 'Aluno' }, { key: 'turma', label: 'Turma' }, { key: 'turno', label: 'Turno' },
      { key: 'A', label: 'Faltas', align: 'right' },
      { key: '_bar', label: '', sortable: false, format: (v, row) => h('div', { class: 'barra-mini', title: `${row.A} falta(s)` }, h('span', { style: { width: `${(row.A / maxA) * 100}%` } })) },
      { key: 'J', label: 'Justificadas', align: 'right' }, { key: 'total', label: 'Chamadas', align: 'right' },
      { key: 'frequencia', label: 'Frequência', align: 'right', format: (v) => h('span', { class: v != null && v < 75 ? 'selo selo-A' : '' }, fmtPct(v)) },
    ];
    const colsTurmas = [
      { key: '_pos', label: '#', sortable: false, format: (v, row) => pos(turmas.indexOf(row)) },
      { key: 'nome', label: 'Turma' }, { key: 'turno', label: 'Turno' }, { key: 'chamadas', label: 'Chamadas', align: 'right' },
      { key: 'A', label: 'Faltas', align: 'right' },
      { key: '_bar', label: '', sortable: false, format: (v, row) => h('div', { class: 'barra-mini' }, h('span', { style: { width: `${(row.A / maxT) * 100}%` } })) },
      { key: 'J', label: 'Justificadas', align: 'right' }, { key: 'mediaFaltasPorChamada', label: 'Faltas/chamada', align: 'right', format: 'num' },
      { key: 'frequencia', label: 'Frequência', align: 'right', format: 'pct' },
    ];
    body.replaceChildren(info,
      h('div', { class: 'grade grade-2 secao' },
        chartCard('Top 10 alunos com mais faltas', (c) => chart(c, { type: 'bar', data: { labels: alunos.slice(0, 10).map((a) => a.nome), datasets: [barDataset('Faltas', alunos.slice(0, 10).map((a) => a.A), CORES.falta), barDataset('Justificadas', alunos.slice(0, 10).map((a) => a.J), CORES.justificada)] }, options: { indexAxis: 'y', scales: { x: { stacked: true, ticks: { precision: 0 }, grid: { color: '#eef1f5' } }, y: { stacked: true, grid: { display: false } } } } })),
        chartCard('Turmas com mais faltas', (c) => chart(c, { type: 'bar', data: { labels: turmas.map((t) => t.nome), datasets: [barDataset('Faltas', turmas.map((t) => t.A), CORES.falta), barDataset('Justificadas', turmas.map((t) => t.J), CORES.justificada)] }, options: { scales: { x: { stacked: true }, y: { stacked: true } } } }))),
      h('section', { class: 'card secao' }, h('div', { class: 'card-topo' }, h('h3', {}, `Ranking de alunos — ${r.label}`)), table(colsAlunos, alunos, { empty: 'Nenhum aluno com faltas no período. 👍' })),
      h('section', { class: 'card' }, h('div', { class: 'card-topo' }, h('h3', {}, `Ranking de turmas — ${r.label}`)), table(colsTurmas, turmas)));
  }
  picker.emit();
}

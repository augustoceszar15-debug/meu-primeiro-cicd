/* Painel principal (dashboard). */
import { api } from '../api.js';
import { state, periodPicker, classSelect, shiftSelect, navigate, can } from '../app.js';
import { h, icon, fmtNum, fmtPct, fmtDate, chartCard, chart, CORES, barDataset, lineDataset, destroyCharts } from '../ui.js';

function kpi(label, value, ico, cor = '', sub = '', isText = false) {
  return h('div', { class: `kpi ${cor}` }, icon(ico), h('div', {},
    h('div', { class: 'kpi-rotulo' }, label),
    h('div', { class: `kpi-valor ${isText ? 'texto' : ''}`, title: isText ? String(value) : null }, value),
    sub ? h('div', { class: 'kpi-sub' }, sub) : null));
}

export async function render(root) {
  const turma = classSelect();
  const turno = shiftSelect();
  const body = h('div');
  let current;
  const picker = periodPicker((f) => { current = f; load(); }, { default: 'dia' });
  turma.addEventListener('change', load);
  turno.addEventListener('change', load);
  root.append(h('div', { class: 'filtros' }, picker.el, h('span', { class: 'espaco' }), turma, turno), body);

  async function load() {
    const r = current.range;
    body.replaceChildren(h('div', { class: 'carregando' }, 'Calculando…'));
    let d;
    try {
      d = await api.get('/api/dashboard', { from: r.from, to: r.to, classId: turma.value, shift: turno.value });
    } catch (e) { body.replaceChildren(h('div', { class: 'aviso aviso-erro' }, icon('alerta'), e.message)); return; }
    destroyCharts();
    const s = d.resumo;
    const single = r.from === r.to;
    const avisos = [];
    if (d.diaSemAula) avisos.push(h('div', { class: 'aviso aviso-info' }, icon('calendario'), h('div', {}, h('strong', {}, `${fmtDate(r.from)}: ${d.diaSemAula.rotulo}`), d.diaSemAula.descricao ? ` — ${d.diaSemAula.descricao}` : '', '. Dias sem aula não geram faltas nem entram nos cálculos.')));
    if (single && d.turmasSemChamada.length && r.from <= state.hoje) {
      avisos.push(h('div', { class: 'aviso aviso-alerta' }, icon('alerta'), h('div', {},
        h('strong', {}, `${d.turmasSemChamada.length} turma(s) sem chamada em ${fmtDate(r.from)}: `),
        d.turmasSemChamada.map((t) => t.name).join(', '), '. ',
        can('chamada') ? h('button', { class: 'btn-link', onclick: () => navigate(`chamada?turma=${d.turmasSemChamada[0].id}&data=${r.from}`) }, 'Fazer chamada agora') : null)));
    }
    if (!s.total && !d.diaSemAula) {
      avisos.push(h('div', { class: 'aviso aviso-info' }, icon('info'), h('div', {}, `Nenhuma chamada registrada em ${r.label}. `,
        d.totais.turmasAtivas === 0 ? 'Comece cadastrando as turmas e os alunos na aba “Turmas e alunos”.' : 'As estatísticas aparecem assim que houver chamadas registradas.')));
    }

    const tm = d.turmaMaisFaltas; const am = d.alunoMaisFaltas;
    const kpis = h('div', { class: 'kpis' },
      kpi('Alunos ativos', fmtNum(d.totais.alunosAtivos), 'turmas', '', `${fmtNum(d.totais.alunosTotal - d.totais.alunosAtivos)} inativos/transferidos`),
      kpi('Turmas ativas', fmtNum(d.totais.turmasAtivas), 'escola'),
      kpi(single ? 'Presentes no dia' : 'Presenças no período', fmtNum(s.P), 'presente', 'verde', single ? '' : `${s.diasComChamada} dia(s) letivo(s) com chamada`),
      kpi(single ? 'Ausentes no dia' : 'Faltas no período', fmtNum(s.A), 'ausente', 'laranja', 'Faltas não justificadas'),
      kpi('Faltas justificadas', fmtNum(s.J), 'info', 'teal', 'Contadas separadamente'),
      kpi(single ? 'Frequência do dia' : 'Frequência', fmtPct(s.frequencia), 'check', 'verde', 'Presenças + justificadas'),
      kpi(single ? 'Faltas do dia (%)' : 'Índice de faltas', fmtPct(s.indiceFaltas), 'estatisticas', 'laranja', `Justificadas: ${fmtPct(s.indiceJustificadas)}`),
      kpi('Turma com mais faltas', tm ? tm.nome : '—', 'ranking', 'amarelo', tm ? `${tm.A} falta(s) · ${fmtPct(tm.frequencia)} de frequência` : 'Sem faltas no período', true),
      kpi('Aluno com mais faltas', am ? am.nome : '—', 'usuario', 'amarelo', am ? `${am.turma} · ${am.A} falta(s)` : 'Sem faltas no período', true));

    const serie = d.serie.dados;
    const tipo = { dia: 'dia', semana: 'semana', mes: 'mês' }[d.serie.tipo];
    const graficos = h('div', { class: 'grade grade-2' },
      chartCard(`Evolução das faltas (por ${tipo})`, (c) => chart(c, {
        type: 'line',
        data: { labels: serie.map((x) => x.rotulo), datasets: [lineDataset('Faltas', serie.map((x) => x.A), CORES.falta), lineDataset('Justificadas', serie.map((x) => x.J), CORES.justificada)] },
      }), { columns: [{ key: 'rotulo', label: 'Período' }, { key: 'A', label: 'Faltas', align: 'right' }, { key: 'J', label: 'Justificadas', align: 'right' }, { key: 'frequencia', label: 'Frequência', align: 'right', format: 'pct' }], rows: serie }),
      chartCard('Presença × ausência', (c) => chart(c, {
        type: 'doughnut',
        data: { labels: ['Presenças', 'Faltas', 'Justificadas'], datasets: [{ data: [s.P, s.A, s.J], backgroundColor: [CORES.presenca, CORES.falta, CORES.justificada], borderColor: '#fff', borderWidth: 2 }] },
        options: { cutout: '62%', plugins: { tooltip: { callbacks: { label: (ctx) => `${ctx.label}: ${fmtNum(ctx.raw)} (${fmtPct(s.total ? Math.round((ctx.raw / s.total) * 1000) / 10 : null)})` } } } },
      }), { columns: [{ key: 'k', label: 'Situação' }, { key: 'v', label: 'Quantidade', align: 'right' }], rows: [{ k: 'Presenças', v: s.P }, { k: 'Faltas', v: s.A }, { k: 'Justificadas', v: s.J }] }),
      chartCard('Turmas com mais faltas', (c) => chart(c, {
        type: 'bar',
        data: { labels: d.rankingTurmas.map((t) => t.nome), datasets: [barDataset('Faltas', d.rankingTurmas.map((t) => t.A), CORES.falta), barDataset('Justificadas', d.rankingTurmas.map((t) => t.J), CORES.justificada)] },
        options: { indexAxis: 'y', scales: { x: { stacked: true, grid: { color: '#eef1f5' }, ticks: { precision: 0 } }, y: { stacked: true, grid: { display: false } } } },
      }), { columns: [{ key: 'nome', label: 'Turma' }, { key: 'A', label: 'Faltas', align: 'right' }, { key: 'J', label: 'Justificadas', align: 'right' }, { key: 'frequencia', label: 'Frequência', align: 'right', format: 'pct' }], rows: d.rankingTurmas }),
      chartCard('Alunos com mais faltas', (c) => chart(c, {
        type: 'bar',
        data: { labels: d.rankingAlunos.map((a) => a.nome), datasets: [barDataset('Faltas', d.rankingAlunos.map((a) => a.A), CORES.falta)] },
        options: { indexAxis: 'y', plugins: { legend: { display: false }, tooltip: { callbacks: { afterLabel: (ctx) => `Turma: ${d.rankingAlunos[ctx.dataIndex].turma}` } } }, scales: { x: { grid: { color: '#eef1f5' }, ticks: { precision: 0 } }, y: { grid: { display: false } } } },
      }), { columns: [{ key: 'nome', label: 'Aluno' }, { key: 'turma', label: 'Turma' }, { key: 'A', label: 'Faltas', align: 'right' }, { key: 'frequencia', label: 'Frequência', align: 'right', format: 'pct' }], rows: d.rankingAlunos }));
    body.replaceChildren(...avisos, kpis, s.total ? graficos : '');
  }
  picker.emit();
}

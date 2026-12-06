/* Relatórios com filtros e exportação PDF/Excel. */
import { api } from '../api.js';
import { periodPicker, classSelect, shiftSelect } from '../app.js';
import { h, icon, table, toast, fmtNum, fmtPct, download } from '../ui.js';

export async function render(root, { params }) {
  const turma = classSelect({ includeArchived: true });
  const turno = shiftSelect();
  const aluno = h('select', { 'aria-label': 'Aluno' }, h('option', { value: '' }, 'Todos os alunos'));
  const body = h('div');
  let current;
  let initialStudent = params.get('aluno') || '';

  async function loadStudents() {
    const list = await api.get('/api/alunos', { classId: turma.value, status: 'todos' });
    const keep = initialStudent || aluno.value;
    aluno.replaceChildren(h('option', { value: '' }, 'Todos os alunos'), ...list.map((s) => h('option', { value: s.id, selected: String(s.id) === String(keep) }, `${s.name} (${s.class_name || '—'}${s.status !== 'ativo' ? `, ${s.status}` : ''})`)));
    initialStudent = '';
  }
  const picker = periodPicker((f) => { current = f; load(); }, { default: 'mes' });
  turma.addEventListener('change', async () => { await loadStudents(); load(); });
  [turno, aluno].forEach((x) => x.addEventListener('change', load));

  const query = () => ({ period: 'personalizado', from: current.range.from, to: current.range.to, classId: turma.value, studentId: aluno.value, shift: turno.value });
  const exp = async (formato, btn) => {
    btn.disabled = true;
    try { await download(`/api/relatorio/exportar?${api.qs({ ...query(), formato })}`, `relatorio.${formato}`); toast(`Relatório ${formato === 'pdf' ? 'PDF' : 'Excel'} gerado.`); } catch (e) { toast(e.message, 'erro'); } finally { btn.disabled = false; }
  };
  const pdfBtn = h('button', { class: 'btn btn-sec', onclick: (e) => exp('pdf', e.currentTarget) }, icon('pdf'), 'Exportar PDF');
  const xlsBtn = h('button', { class: 'btn btn-sec', onclick: (e) => exp('xlsx', e.currentTarget) }, icon('excel'), 'Exportar Excel');
  root.append(h('div', { class: 'filtros' }, picker.el, h('span', { class: 'espaco' }), turma, aluno, turno, pdfBtn, xlsBtn), body);

  async function load() {
    if (!current) return;
    body.replaceChildren(h('div', { class: 'carregando' }, 'Gerando relatório…'));
    let r;
    try { r = await api.get('/api/relatorio', query()); } catch (e) { body.replaceChildren(h('div', { class: 'aviso aviso-erro' }, icon('alerta'), e.message)); return; }
    const s = r.resumo;
    const single = r.periodo.from === r.periodo.to;
    const sec = (title, content) => h('section', { class: 'card secao' }, h('div', { class: 'card-topo' }, h('h3', {}, title)), content);
    body.replaceChildren(
      h('section', { class: 'card secao' },
        h('h2', { style: { fontSize: '1.2rem' } }, r.titulo), h('p', { class: 'muted', style: { margin: '4px 0 12px' } }, r.descricao),
        h('div', { class: 'resumo-chamada' },
          h('div', {}, h('strong', {}, fmtNum(s.diasComChamada)), h('span', {}, 'Dias letivos com chamada')),
          h('div', {}, h('strong', {}, fmtNum(s.chamadas)), h('span', {}, 'Chamadas')),
          h('div', {}, h('strong', {}, fmtNum(s.P)), h('span', {}, 'Presenças')),
          h('div', {}, h('strong', {}, fmtNum(s.A)), h('span', {}, 'Faltas')),
          h('div', {}, h('strong', {}, fmtNum(s.J)), h('span', {}, 'Justificadas')),
          h('div', {}, h('strong', {}, fmtPct(s.frequencia)), h('span', {}, 'Frequência'))),
        !s.total ? h('div', { class: 'aviso aviso-info' }, icon('info'), 'Nenhuma chamada registrada no período com estes filtros.') : null),
      sec(`Quantidade de faltas por aluno (${r.porAluno.length})`, table([
        { key: 'nome', label: 'Aluno' }, { key: 'turma', label: 'Turma' }, { key: 'total', label: 'Chamadas', align: 'right' },
        { key: 'P', label: 'Presenças', align: 'right' }, { key: 'A', label: 'Faltas', align: 'right' }, { key: 'J', label: 'Justificadas', align: 'right' },
        { key: 'frequencia', label: 'Frequência', align: 'right', format: 'pct' },
      ], r.porAluno, { maxRows: 500 })),
      sec('Quantidade de faltas por turma', table([
        { key: 'nome', label: 'Turma' }, { key: 'turno', label: 'Turno' }, { key: 'chamadas', label: 'Chamadas', align: 'right' },
        { key: 'P', label: 'Presenças', align: 'right' }, { key: 'A', label: 'Faltas', align: 'right' }, { key: 'J', label: 'Justificadas', align: 'right' },
        { key: 'frequencia', label: 'Frequência', align: 'right', format: 'pct' },
      ], r.porTurma)),
      sec(`Alunos ausentes (${r.ocorrencias.length} ocorrência(s))`, table([
        { key: 'dataISO', label: 'Data', format: 'date' }, { key: 'turma', label: 'Turma' }, { key: 'aluno', label: 'Aluno' },
        { key: 'situacao', label: 'Situação', format: (v, row) => h('span', { class: `selo selo-${row.status}` }, v) },
      ], r.ocorrencias, { maxRows: 500, empty: 'Nenhuma ausência no período.' })),
      single || r.aluno ? sec(`Alunos presentes (${r.presentes.length})`, table([
        { key: 'dataISO', label: 'Data', format: 'date' }, { key: 'turma', label: 'Turma' }, { key: 'aluno', label: 'Aluno' },
      ], r.presentes, { maxRows: 500 })) : null,
      r.porMes.length > 1 ? sec('Frequência por mês', table([
        { key: 'rotulo', label: 'Mês' }, { key: 'P', label: 'Presenças', align: 'right' }, { key: 'A', label: 'Faltas', align: 'right' },
        { key: 'J', label: 'Justificadas', align: 'right' }, { key: 'frequencia', label: 'Frequência', align: 'right', format: 'pct' },
      ], r.porMes, { compact: true })) : null,
      sec(`Histórico de chamadas (${r.chamadas.length})`, table([
        { key: 'date', label: 'Data', format: 'date' }, { key: 'turma', label: 'Turma' }, { key: 'total', label: 'Alunos', align: 'right' },
        { key: 'P', label: 'Presentes', align: 'right' }, { key: 'A', label: 'Faltas', align: 'right' }, { key: 'J', label: 'Justificadas', align: 'right' },
        { key: 'frequencia', label: 'Frequência', align: 'right', format: 'pct' },
        { key: 'desconsiderada', label: '', format: (v) => (v ? h('span', { class: 'selo selo-cinza', title: 'Data marcada como dia sem aula no calendário' }, 'fora das estatísticas') : '') },
      ], r.chamadas, { maxRows: 500 })),
      r.diasSemAula.length ? sec('Dias sem aula no período (não entram nos cálculos)', table([
        { key: 'data', label: 'Data' }, { key: 'tipo', label: 'Tipo' }, { key: 'descricao', label: 'Descrição' },
      ], r.diasSemAula, { compact: true, maxRows: 400 })) : null);
  }

  await loadStudents();
  picker.emit();
}

/* Cadastro de turmas e alunos. */
import { api } from '../api.js';
import { state, can, loadClasses, classSelect } from '../app.js';
import { h, icon, toast, confirmar, formModal, modal, table, fmtPct, fmtDate } from '../ui.js';

export async function render(root, { params }) {
  const editable = can('cadastro');
  let tab = params.get('aba') || 'turmas';
  let selectedClass = params.get('turma') || '';
  const tabs = h('div', { class: 'abas', role: 'tablist' });
  const body = h('div');
  root.append(tabs, body);

  const TABS = [['turmas', 'Turmas'], ['alunos', 'Alunos'], ['geral', 'Visão geral (turmas e alunos)']];
  function drawTabs() {
    tabs.replaceChildren(...TABS.map(([k, l]) => h('button', { class: `aba ${tab === k ? 'ativa' : ''}`, role: 'tab', 'aria-selected': tab === k ? 'true' : 'false', onclick: () => { tab = k; drawTabs(); show(); } }, l)));
  }
  async function show() {
    body.replaceChildren(h('div', { class: 'carregando' }, 'Carregando…'));
    try {
      if (tab === 'turmas') await showClasses();
      else if (tab === 'alunos') await showStudents();
      else await showOverview();
    } catch (e) { body.replaceChildren(h('div', { class: 'aviso aviso-erro' }, icon('alerta'), e.message)); }
  }

  /* ---------------- Turmas ---------------- */
  let showArchived = false;
  async function showClasses() {
    await loadClasses(true);
    const list = state.turmas.filter((t) => showArchived || !t.archived);
    const years = [...new Set(state.turmas.map((t) => t.year))].sort((a, b) => b - a);
    const arch = h('label', { class: 'periodo' }, h('input', { type: 'checkbox', checked: showArchived, onchange: (e) => { showArchived = e.target.checked; showClasses(); } }), 'Mostrar arquivadas');
    const totalAlunos = list.filter((t) => !t.archived).reduce((s, t) => s + t.alunos_ativos, 0);
    const bar = h('div', { class: 'filtros' },
      h('strong', {}, `${list.filter((t) => !t.archived).length} turma(s) ativa(s) · ${totalAlunos} aluno(s) ativo(s)`),
      h('span', { class: 'espaco' }), arch,
      editable ? h('button', { class: 'btn btn-primario', onclick: () => classForm() }, icon('mais'), 'Nova turma') : null);
    const grid = h('div', { class: 'turma-cartoes' });
    for (const y of years) {
      const ofYear = list.filter((t) => t.year === y);
      if (!ofYear.length) continue;
      grid.append(h('h3', { class: 'secao-titulo', style: { gridColumn: '1 / -1' } }, `Ano letivo ${y}`));
      for (const t of ofYear) {
        grid.append(h('div', { class: 'turma-cartao' },
          h('div', { class: 'card-topo' }, h('h4', {}, t.name), t.archived ? h('span', { class: 'selo selo-cinza' }, 'Arquivada') : h('span', { class: 'selo selo-ativo' }, t.shift)),
          h('div', { class: 'muted' }, `${t.grade || 'Série não informada'} · ${t.shift}`),
          h('div', { style: { display: 'flex', alignItems: 'baseline', gap: '6px', margin: '8px 0' } }, h('span', { class: 'num' }, t.alunos_ativos), h('span', { class: 'muted' }, `aluno(s) ativo(s)${t.alunos_total > t.alunos_ativos ? ` · ${t.alunos_total - t.alunos_ativos} inativo(s)` : ''}`)),
          h('div', { class: 'muted', style: { fontSize: '.82rem' } }, `${t.chamadas} chamada(s) registrada(s)`),
          h('div', { class: 'acoes-linha', style: { marginTop: '8px', justifyContent: 'flex-start' } },
            h('button', { class: 'btn btn-sec btn-peq', onclick: () => { selectedClass = String(t.id); tab = 'alunos'; drawTabs(); show(); } }, 'Ver alunos'),
            editable ? h('button', { class: 'btn-icone', title: 'Editar turma', 'aria-label': `Editar turma ${t.name}`, onclick: () => classForm(t) }, icon('editar')) : null,
            editable ? h('button', { class: 'btn-icone', title: t.archived ? 'Reativar turma' : 'Arquivar turma', 'aria-label': t.archived ? 'Reativar turma' : 'Arquivar turma', onclick: () => archiveClass(t) }, icon('arquivo')) : null,
            editable ? h('button', { class: 'btn-icone', title: 'Excluir turma', 'aria-label': `Excluir turma ${t.name}`, onclick: () => deleteClass(t) }, icon('lixo')) : null)));
      }
    }
    if (!list.length) grid.append(h('div', { class: 'vazio', style: { gridColumn: '1 / -1' } }, 'Nenhuma turma cadastrada. Clique em “Nova turma” para começar.'));
    body.replaceChildren(bar, grid);
  }

  function classForm(t) {
    const year = Number(state.hoje.slice(0, 4));
    const defYear = Number(state.hoje.slice(5, 7)) >= 11 ? year + 1 : year; // em dezembro, prepara o próximo ano letivo
    formModal({
      title: t ? `Editar turma ${t.name}` : 'Nova turma',
      fields: [
        { name: 'name', label: 'Nome ou número da turma', required: true, value: t ? t.name : '', placeholder: 'Ex.: 8º A, 701, 1ª série B' },
        { name: 'grade', label: 'Série / ano escolar', value: t ? t.grade : '', placeholder: 'Ex.: 8º ano' },
        { name: 'shift', label: 'Turno', type: 'select', required: true, value: t ? t.shift : 'Manhã', options: state.me.turnos.map((x) => ({ value: x, label: x })) },
        { name: 'year', label: 'Ano letivo', type: 'number', required: true, value: t ? t.year : defYear, min: 2000, max: 2100 },
      ],
      onSubmit: async (d) => {
        if (t) await api.put(`/api/turmas/${t.id}`, d); else await api.post('/api/turmas', d);
        toast(t ? 'Turma atualizada.' : 'Turma criada.');
        await showClasses();
      },
    });
  }
  async function archiveClass(t) {
    const ok = await confirmar({ title: t.archived ? 'Reativar turma' : 'Arquivar turma', message: t.archived ? `Reativar a turma ${t.name}?` : `Arquivar a turma ${t.name}?\n\nEla deixa de aparecer em novas chamadas, mas todo o histórico é preservado.`, confirmText: t.archived ? 'Reativar' : 'Arquivar' });
    if (!ok) return;
    try { await api.put(`/api/turmas/${t.id}`, { archived: !t.archived }); toast('Turma atualizada.'); await showClasses(); } catch (e) { toast(e.message, 'erro'); }
  }
  async function deleteClass(t) {
    const ok = await confirmar({ title: 'Excluir turma', message: `Excluir definitivamente a turma ${t.name}?\n\nSó é possível excluir turmas sem alunos e sem chamadas. Para preservar o histórico, prefira arquivar.`, confirmText: 'Excluir', danger: true });
    if (!ok) return;
    try { await api.del(`/api/turmas/${t.id}`); toast('Turma excluída.'); await showClasses(); } catch (e) { toast(e.message, 'erro', 6000); }
  }

  /* ---------------- Alunos ---------------- */
  let statusFilter = 'ativo'; let q = '';
  async function showStudents() {
    await loadClasses(true);
    const turma = classSelect({ value: selectedClass, includeArchived: true });
    const status = h('select', { 'aria-label': 'Situação' }, [['ativo', 'Ativos'], ['inativo', 'Inativos'], ['transferido', 'Transferidos'], ['todos', 'Todos']].map(([v, l]) => h('option', { value: v, selected: v === statusFilter }, l)));
    const busca = h('input', { type: 'search', placeholder: 'Buscar por nome ou matrícula…', value: q, 'aria-label': 'Buscar aluno' });
    const listBox = h('div');
    const reload = async () => {
      selectedClass = turma.value; statusFilter = status.value; q = busca.value;
      const rows = await api.get('/api/alunos', { classId: selectedClass, status: statusFilter, q });
      listBox.replaceChildren(h('div', { class: 'muted', style: { margin: '0 0 8px' } }, `${rows.length} aluno(s) encontrado(s)`), table([
        { key: 'name', label: 'Nome completo' },
        { key: 'enrollment', label: 'Matrícula' },
        { key: 'class_name', label: 'Turma' },
        { key: 'status', label: 'Situação', format: (v) => h('span', { class: `selo selo-${v}` }, v) },
        { key: 'id', label: '', sortable: false, format: (v, r) => h('div', { class: 'acoes-linha', onclick: (e) => e.stopPropagation() },
          editable ? h('button', { class: 'btn-icone', title: 'Editar', 'aria-label': `Editar ${r.name}`, onclick: () => studentForm(r, reload) }, icon('editar')) : null,
          editable ? h('button', { class: 'btn-icone', title: 'Transferir de turma', 'aria-label': `Transferir ${r.name}`, onclick: () => transfer(r, reload) }, icon('transferir')) : null,
          editable ? h('button', { class: 'btn-icone', title: r.status === 'ativo' ? 'Arquivar (inativar)' : 'Reativar', 'aria-label': r.status === 'ativo' ? `Arquivar ${r.name}` : `Reativar ${r.name}`, onclick: () => toggleStatus(r, reload) }, icon('arquivo')) : null,
          editable ? h('button', { class: 'btn-icone', title: 'Excluir', 'aria-label': `Excluir ${r.name}`, onclick: () => removeStudent(r, reload) }, icon('lixo')) : null) },
      ], rows, { empty: 'Nenhum aluno encontrado com esses filtros.', onRow: (r) => studentDetail(r), rowClass: (r) => (r.status !== 'ativo' ? 'inativo' : '') }));
    };
    let deb;
    busca.addEventListener('input', () => { clearTimeout(deb); deb = setTimeout(reload, 250); });
    turma.addEventListener('change', reload);
    status.addEventListener('change', reload);
    body.replaceChildren(h('div', { class: 'filtros' }, turma, status, busca, h('span', { class: 'espaco' }),
      editable ? h('button', { class: 'btn btn-sec', onclick: () => bulkForm(reload) }, icon('mais'), 'Adicionar vários') : null,
      editable ? h('button', { class: 'btn btn-primario', onclick: () => studentForm(null, reload) }, icon('mais'), 'Novo aluno') : null),
    h('section', { class: 'card' }, listBox));
    await reload();
  }

  const activeClassOptions = () => state.turmas.filter((t) => !t.archived).map((t) => ({ value: t.id, label: `${t.name} · ${t.shift} (${t.year})` }));

  function studentForm(s, after) {
    if (!s && !activeClassOptions().length) { toast('Cadastre uma turma antes de adicionar alunos.', 'erro'); return; }
    const fields = [
      { name: 'name', label: 'Nome completo', required: true, value: s ? s.name : '' },
      { name: 'enrollment', label: 'Matrícula / identificador (opcional)', value: s ? s.enrollment || '' : '' },
    ];
    if (!s) fields.push({ name: 'class_id', label: 'Turma', type: 'select', required: true, value: selectedClass || '', options: activeClassOptions() });
    else fields.push({ name: 'status', label: 'Situação da matrícula', type: 'select', value: s.status, options: [{ value: 'ativo', label: 'Ativo' }, { value: 'inativo', label: 'Inativo' }, { value: 'transferido', label: 'Transferido (saiu da escola)' }], hint: 'Alunos inativos ou transferidos não aparecem em novas chamadas; o histórico é mantido.' });
    formModal({
      title: s ? 'Editar aluno' : 'Novo aluno', fields,
      onSubmit: async (d) => {
        if (s) await api.put(`/api/alunos/${s.id}`, d); else await api.post('/api/alunos', d);
        toast(s ? 'Aluno atualizado.' : 'Aluno cadastrado.');
        await after();
      },
    });
  }

  function bulkForm(after) {
    if (!activeClassOptions().length) { toast('Cadastre uma turma antes de adicionar alunos.', 'erro'); return; }
    formModal({
      title: 'Adicionar vários alunos',
      fields: [
        { name: 'class_id', label: 'Turma', type: 'select', required: true, value: selectedClass || '', options: activeClassOptions() },
        { name: 'texto', label: 'Nomes (um por linha)', type: 'textarea', rows: 10, placeholder: 'Ana Souza Lima\nBruno Carvalho; 2026001\n…', hint: 'Opcional: informe a matrícula após ponto e vírgula. Você pode colar uma coluna do Excel.' },
      ],
      submitText: 'Cadastrar',
      onSubmit: async (d) => {
        const r = await api.post('/api/alunos/lote', d);
        toast(`${r.created.length} aluno(s) cadastrado(s).`);
        if (r.errors.length) modal({ title: 'Alguns nomes não foram cadastrados', body: h('ul', {}, r.errors.map((e) => h('li', {}, e))), actions: [{ label: 'Fechar', class: 'btn-primario' }] });
        await after();
      },
    });
  }

  function transfer(s, after) {
    const opts = activeClassOptions().filter((o) => o.value !== s.class_id);
    if (!opts.length) { toast('Não há outra turma ativa para transferir.', 'erro'); return; }
    formModal({
      title: `Transferir ${s.name}`,
      fields: [{ name: 'class_id', label: `Turma atual: ${s.class_name}. Nova turma:`, type: 'select', required: true, options: opts, hint: 'As chamadas anteriores continuam registradas na turma antiga. O aluno passa a aparecer nas novas chamadas da turma de destino.' }],
      submitText: 'Transferir',
      onSubmit: async (d) => { await api.post(`/api/alunos/${s.id}/transferir`, d); toast('Aluno transferido.'); await after(); },
    });
  }

  async function toggleStatus(s, after) {
    const toActive = s.status !== 'ativo';
    const ok = await confirmar({ title: toActive ? 'Reativar aluno' : 'Arquivar aluno', message: toActive ? `Reativar ${s.name}? Ele voltará a aparecer nas chamadas da turma ${s.class_name}.` : `Arquivar ${s.name} (situação “inativo”)?\n\nO aluno deixa de aparecer em novas chamadas. O histórico de presenças e faltas é preservado.`, confirmText: toActive ? 'Reativar' : 'Arquivar' });
    if (!ok) return;
    try { await api.put(`/api/alunos/${s.id}`, { status: toActive ? 'ativo' : 'inativo' }); toast('Situação atualizada.'); await after(); } catch (e) { toast(e.message, 'erro'); }
  }

  async function removeStudent(s, after) {
    const ok = await confirmar({ title: 'Excluir aluno', message: `Excluir definitivamente ${s.name}?\n\nSó é possível excluir alunos sem registros de chamada (ex.: cadastro feito por engano). Para os demais, use “Arquivar”.`, confirmText: 'Excluir', danger: true });
    if (!ok) return;
    try { await api.del(`/api/alunos/${s.id}`); toast('Aluno excluído.'); await after(); } catch (e) { toast(e.message, 'erro', 6000); }
  }

  async function studentDetail(s) {
    const year = state.hoje.slice(0, 4);
    const d = await api.get(`/api/alunos/${s.id}`, { ano: year });
    const r = d.resumo;
    modal({
      title: s.name, wide: true,
      body: h('div', {},
        h('p', { class: 'muted' }, `Turma: ${d.aluno.class_name || '—'} · Situação: ${d.aluno.status}${d.aluno.enrollment ? ` · Matrícula ${d.aluno.enrollment}` : ''}`),
        h('div', { class: 'resumo-chamada' },
          h('div', {}, h('strong', {}, r.total), h('span', {}, `Chamadas em ${year}`)),
          h('div', {}, h('strong', {}, r.P), h('span', {}, 'Presenças')),
          h('div', {}, h('strong', {}, r.A), h('span', {}, 'Faltas')),
          h('div', {}, h('strong', {}, r.J), h('span', {}, 'Justificadas')),
          h('div', {}, h('strong', {}, fmtPct(r.frequencia)), h('span', {}, 'Frequência'))),
        h('h4', {}, 'Por mês'),
        table([{ key: 'rotulo', label: 'Mês' }, { key: 'P', label: 'Presenças', align: 'right' }, { key: 'A', label: 'Faltas', align: 'right' }, { key: 'J', label: 'Justif.', align: 'right' }, { key: 'frequencia', label: 'Freq.', align: 'right', format: 'pct' }], d.porMes, { compact: true, empty: 'Sem chamadas neste ano.' }),
        h('h4', { style: { marginTop: '12px' } }, 'Datas das faltas'),
        d.faltas.length ? h('p', {}, d.faltas.map((f) => `${fmtDate(f.data)}${f.status === 'J' ? ' (justificada)' : ''}`).join(' · ')) : h('p', { class: 'muted' }, 'Nenhuma falta.'),
        d.transferencias.length ? h('div', {}, h('h4', {}, 'Transferências'), h('ul', {}, d.transferencias.map((t) => h('li', {}, `${fmtDate(t.date)}: ${t.de || '—'} → ${t.para || '—'}`)))) : null),
      actions: [{ label: 'Ver relatório completo', class: 'btn-sec', onClick: () => { location.hash = `#/relatorios?aluno=${s.id}`; } }, { label: 'Fechar', class: 'btn-primario' }],
    });
  }

  /* ---------------- Visão geral ---------------- */
  async function showOverview() {
    const data = await api.get('/api/visao-geral', { status: 'ativo' });
    const total = data.reduce((s, c) => s + c.alunos_ativos, 0);
    const resumo = table([
      { key: 'name', label: 'Turma' }, { key: 'grade', label: 'Série' }, { key: 'shift', label: 'Turno' }, { key: 'year', label: 'Ano', align: 'right' },
      { key: 'alunos_ativos', label: 'Alunos ativos', align: 'right' }, { key: 'alunos_total', label: 'Total (incl. inativos)', align: 'right' },
    ], data, { empty: 'Nenhuma turma cadastrada.' });
    const detalhes = data.map((c) => h('details', { class: 'card', style: { marginBottom: '8px' } },
      h('summary', { style: { cursor: 'pointer', fontWeight: 600 } }, `${c.name} · ${c.shift} — ${c.alunos.length} aluno(s)`),
      c.alunos.length ? h('ol', {}, c.alunos.map((a) => h('li', {}, a.name, a.enrollment ? h('small', { class: 'muted' }, ` (mat. ${a.enrollment})`) : null))) : h('p', { class: 'muted' }, 'Sem alunos ativos.')));
    body.replaceChildren(
      h('div', { class: 'kpis' },
        h('div', { class: 'kpi' }, icon('escola'), h('div', {}, h('div', { class: 'kpi-rotulo' }, 'Turmas ativas'), h('div', { class: 'kpi-valor' }, data.length))),
        h('div', { class: 'kpi verde' }, icon('turmas'), h('div', {}, h('div', { class: 'kpi-rotulo' }, 'Total de alunos ativos'), h('div', { class: 'kpi-valor' }, total)))),
      h('section', { class: 'card secao' }, h('div', { class: 'card-topo' }, h('h3', {}, 'Quantidade de alunos por turma')), resumo),
      h('h3', { class: 'secao-titulo' }, 'Alunos de cada turma'), ...detalhes);
  }

  drawTabs();
  await show();
}

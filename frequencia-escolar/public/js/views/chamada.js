/* Realizar chamada: marcar presença/ausência/justificativa, salvar, editar. */
import { api } from '../api.js';
import { state, classSelect, can, loadClasses } from '../app.js';
import { h, icon, toast, confirmar, fmtDate, fmtPct, addDays, table, DIAS_LONGOS, weekday } from '../ui.js';

const draftKey = (c, d) => `rascunho-chamada:${c}:${d}`;

export async function render(root, { params }) {
  await loadClasses(true);
  const ativas = state.turmas.filter((t) => !t.archived);
  const turma = classSelect({ all: false, value: params.get('turma') || (ativas[0] && ativas[0].id) || '' });
  const data = h('input', { type: 'date', value: params.get('data') || state.hoje, max: state.hoje, 'aria-label': 'Data da chamada' });
  const ant = h('button', { class: 'btn-icone', 'aria-label': 'Dia anterior', title: 'Dia anterior', onclick: () => { data.value = addDays(data.value, -1); load(); } }, icon('esquerda'));
  const prox = h('button', { class: 'btn-icone', 'aria-label': 'Próximo dia', title: 'Próximo dia', onclick: () => { if (data.value < state.hoje) { data.value = addDays(data.value, 1); load(); } } }, icon('direita'));
  const body = h('div');
  root.append(h('div', { class: 'filtros' },
    h('label', { class: 'campo', style: { minWidth: '200px' } }, h('span', {}, 'Turma'), turma),
    h('label', { class: 'campo' }, h('span', {}, 'Data da chamada'), h('div', { class: 'periodo' }, ant, data, prox,
      h('button', { class: 'btn btn-sec btn-peq', onclick: () => { data.value = state.hoje; load(); } }, 'Hoje')))), body);

  if (!ativas.length) {
    body.append(h('div', { class: 'aviso aviso-info' }, icon('info'), h('div', {}, 'Nenhuma turma ativa cadastrada. ', h('a', { href: '#/turmas' }, 'Cadastre turmas e alunos'), ' para começar a fazer chamadas.')));
    return;
  }

  let roll = null; let marks = new Map(); let notes = ''; let timer = null; let saving = false; let dirty = false;
  const statusEl = h('span', { class: 'salvo-status' });

  turma.addEventListener('change', load);
  data.addEventListener('change', load);

  async function flush() {
    if (timer) { clearTimeout(timer); timer = null; await autosave(); }
  }

  async function load() {
    await flush();
    if (!turma.value || !data.value) return;
    history.replaceState(null, '', `#/chamada?turma=${turma.value}&data=${data.value}`);
    body.replaceChildren(h('div', { class: 'carregando' }, 'Carregando lista…'));
    try { roll = await api.get('/api/chamada', { classId: turma.value, date: data.value }); } catch (e) { body.replaceChildren(h('div', { class: 'aviso aviso-erro' }, icon('alerta'), e.message)); return; }
    marks = new Map(roll.alunos.map((a) => [a.id, a.presenca]));
    notes = roll.chamada ? roll.chamada.notes : '';
    dirty = false;
    if (!roll.chamada) {
      const draft = localStorage.getItem(draftKey(turma.value, data.value));
      if (draft) {
        try {
          const dd = JSON.parse(draft);
          for (const [id, st] of Object.entries(dd.marks || {})) if (marks.has(Number(id))) marks.set(Number(id), st);
          notes = dd.notes || '';
          toast('Rascunho não salvo desta chamada foi recuperado.', 'info');
        } catch { /* rascunho inválido */ }
      }
    }
    draw();
  }

  function saveDraft() {
    if (roll && !roll.chamada) localStorage.setItem(draftKey(turma.value, data.value), JSON.stringify({ marks: Object.fromEntries(marks), notes }));
  }

  function counts() {
    const c = { P: 0, A: 0, J: 0, pend: 0 };
    for (const v of marks.values()) { if (v) c[v] += 1; else c.pend += 1; }
    return c;
  }

  function records() { return [...marks.entries()].filter(([, s]) => s).map(([student_id, status]) => ({ student_id, status })); }

  async function autosave() {
    if (!roll || !roll.chamada || !dirty || saving) return;
    const c = counts();
    if (c.pend) { statusEl.replaceChildren(icon('alerta'), 'Marque todos os alunos para salvar.'); return; }
    saving = true;
    statusEl.replaceChildren(icon('relogio'), 'Salvando…');
    try {
      const r = await api.put(`/api/chamada/${roll.chamada.id}`, { records: records(), notes });
      dirty = false;
      statusEl.replaceChildren(icon('check'), `Alterações salvas automaticamente às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`);
      renderSummary(r);
    } catch (e) {
      statusEl.replaceChildren(icon('alerta'), `Não salvo: ${e.message}`);
      toast(e.message, 'erro');
    } finally { saving = false; }
  }

  function changed() {
    dirty = true;
    updateCounters();
    if (roll.chamada) { clearTimeout(timer); timer = setTimeout(() => { timer = null; autosave(); }, 900); statusEl.replaceChildren(icon('relogio'), 'Alterações pendentes…'); }
    else saveDraft();
  }

  let counterEl; let saveBtn; let summaryEl; let listEl;

  function updateCounters() {
    const c = counts();
    counterEl.replaceChildren(
      h('span', { class: 'selo selo-P' }, `Presentes: ${c.P}`),
      h('span', { class: 'selo selo-A' }, `Ausentes: ${c.A}`),
      h('span', { class: 'selo selo-J' }, `Justificados: ${c.J}`),
      c.pend ? h('span', { class: 'selo selo-alerta' }, `Sem marcação: ${c.pend}`) : null);
    if (saveBtn) { saveBtn.disabled = !!c.pend || !roll.alunos.length; saveBtn.title = c.pend ? 'Marque todos os alunos' : ''; }
    for (const row of listEl.children) {
      const id = Number(row.dataset.id);
      const st = marks.get(id);
      row.classList.toggle('pendente', !st);
      row.querySelectorAll('button[data-st]').forEach((b) => {
        b.className = st === b.dataset.st ? `on-${st}` : '';
        b.setAttribute('aria-pressed', st === b.dataset.st ? 'true' : 'false');
      });
    }
  }

  function renderSummary(s) {
    summaryEl.replaceChildren(h('section', { class: 'card' },
      h('div', { class: 'card-topo' }, h('h3', {}, `Resumo da chamada — ${roll.turma.name} · ${fmtDate(s.data)}`)),
      h('div', { class: 'resumo-chamada' },
        h('div', {}, h('strong', {}, s.matriculados), h('span', {}, 'Matriculados (ativos)')),
        h('div', {}, h('strong', {}, s.presentes), h('span', {}, 'Presentes')),
        h('div', {}, h('strong', {}, s.ausentes), h('span', {}, 'Ausentes')),
        h('div', {}, h('strong', {}, s.justificados), h('span', {}, 'Faltas justificadas')),
        h('div', {}, h('strong', {}, fmtPct(s.frequencia)), h('span', {}, 'Frequência da turma'))),
      h('div', { class: 'grade grade-2' },
        h('div', {}, h('h4', {}, `Ausentes (${s.listaAusentes.length})`), s.listaAusentes.length ? h('ol', {}, s.listaAusentes.map((n) => h('li', {}, n))) : h('p', { class: 'muted' }, 'Nenhum aluno ausente.')),
        h('div', {}, h('h4', {}, `Faltas justificadas (${s.listaJustificados.length})`), s.listaJustificados.length ? h('ol', {}, s.listaJustificados.map((n) => h('li', {}, n))) : h('p', { class: 'muted' }, 'Nenhuma.')))));
  }

  async function recent() {
    const box = h('section', { class: 'card' }, h('div', { class: 'card-topo' }, h('h3', {}, 'Últimas chamadas desta turma')));
    try {
      const rows = await api.get('/api/chamadas', { period: 'personalizado', from: addDays(state.hoje, -120), to: state.hoje, classId: turma.value });
      box.append(table([
        { key: 'date', label: 'Data', format: 'date' }, { key: 'P', label: 'Presentes', align: 'right' }, { key: 'A', label: 'Ausentes', align: 'right' },
        { key: 'J', label: 'Justificadas', align: 'right' }, { key: 'frequencia', label: 'Frequência', align: 'right', format: 'pct' },
      ], rows, { maxRows: 10, empty: 'Nenhuma chamada nos últimos 120 dias.', onRow: (r) => { data.value = r.date; load(); }, compact: true }));
    } catch (e) { box.append(h('p', { class: 'muted' }, e.message)); }
    return box;
  }

  async function draw() {
    const info = roll.dia;
    const avisos = [];
    const blocked = info.semAula || info.futuro;
    if (info.semAula) avisos.push(h('div', { class: 'aviso aviso-erro' }, icon('calendario'), h('div', {}, h('strong', {}, `${fmtDate(roll.data)} — ${info.semAula.rotulo}`), info.semAula.descricao ? `: ${info.semAula.descricao}` : '', '. Não é possível registrar chamada em dia sem aula (feriado, férias, recesso). ', roll.chamada ? 'A chamada existente fica fora das estatísticas.' : '')));
    if (info.futuro) avisos.push(h('div', { class: 'aviso aviso-erro' }, icon('alerta'), 'Não é possível registrar chamada em data futura.'));
    if (!blocked && info.fimDeSemana) avisos.push(h('div', { class: 'aviso aviso-alerta' }, icon('alerta'), `${fmtDate(roll.data)} é ${info.diaSemana}. Registre apenas se houve aula (ex.: sábado letivo).`));
    if (!blocked && info.foraDoAnoLetivo) avisos.push(h('div', { class: 'aviso aviso-alerta' }, icon('alerta'), 'Esta data está fora do período do ano letivo cadastrado no calendário.'));
    if (roll.chamada) avisos.push(h('div', { class: 'aviso aviso-ok' }, icon('check'), h('div', {}, h('strong', {}, 'Chamada já registrada. '), `Criada por ${roll.chamada.criado_por || '—'}${roll.chamada.alterado_por && roll.chamada.updated_at !== roll.chamada.created_at ? `, última alteração por ${roll.chamada.alterado_por}` : ''}. Você está no modo de edição: as alterações são salvas automaticamente, sem duplicar a chamada.`)));

    const editable = can('chamada') && !blocked;
    counterEl = h('div', { class: 'contadores' });
    listEl = h('div', { class: 'lista-chamada' });
    summaryEl = h('div', { class: 'secao' });
    const busca = h('input', { type: 'search', placeholder: 'Filtrar aluno…', 'aria-label': 'Filtrar aluno' });
    busca.addEventListener('input', () => {
      const q = busca.value.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
      for (const row of listEl.children) row.hidden = q && !row.dataset.nome.includes(q);
    });

    roll.alunos.forEach((a, i) => {
      const btns = h('div', { class: 'opcoes-presenca', role: 'group', 'aria-label': `Presença de ${a.name}` },
        ['P', 'A', 'J'].map((st) => h('button', {
          type: 'button', 'data-st': st, disabled: !editable, title: { P: 'Presente', A: 'Ausente', J: 'Falta justificada' }[st],
          onclick: () => { marks.set(a.id, marks.get(a.id) === st && !roll.chamada ? null : st); changed(); },
        }, { P: 'P', A: 'F', J: 'FJ' }[st])));
      const extra = a.status !== 'ativo' ? ` · ${a.status} (mantido no histórico)` : a.novo ? ' · incluído após a chamada' : '';
      listEl.append(h('div', { class: 'aluno-linha', 'data-id': a.id, 'data-nome': a.name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '') },
        h('span', { class: 'aluno-num' }, i + 1),
        h('div', { class: 'aluno-nome' }, a.name, (a.enrollment || extra) ? h('small', {}, `${a.enrollment ? `Matrícula ${a.enrollment}` : ''}${extra}`) : null),
        btns));
    });

    const notesEl = h('textarea', { rows: 2, placeholder: 'Observações da chamada (opcional)', disabled: !editable }, notes);
    notesEl.addEventListener('input', () => { notes = notesEl.value; changed(); });

    const allP = h('button', { class: 'btn btn-sucesso', disabled: !editable, onclick: () => {
      const fillAll = counts().pend === 0; // sem pendentes: marca todos como presentes
      for (const id of marks.keys()) if (fillAll || !marks.get(id)) marks.set(id, 'P');
      changed();
    } }, icon('check'), 'Marcar todos como presentes');
    allP.title = 'Marca como presentes os alunos sem marcação (mantém as faltas já marcadas). Se todos já estiverem marcados, marca todos como presentes.';
    const clear = h('button', { class: 'btn btn-sec', disabled: !editable || !!roll.chamada, onclick: () => { for (const id of marks.keys()) marks.set(id, null); changed(); } }, 'Limpar marcações');

    saveBtn = null;
    let actions;
    if (roll.chamada) {
      statusEl.replaceChildren(icon('check'), 'Sem alterações pendentes.');
      actions = h('div', { class: 'chamada-barra' }, statusEl, h('div', { class: 'periodo' },
        editable ? h('button', { class: 'btn btn-primario', onclick: async () => { clearTimeout(timer); timer = null; dirty = true; await autosave(); } }, 'Salvar alterações agora') : null,
        can('usuarios') ? h('button', { class: 'btn btn-perigo', onclick: removeRoll }, icon('lixo'), 'Excluir chamada') : null));
    } else {
      saveBtn = h('button', { class: 'btn btn-primario', disabled: !editable, onclick: saveNew }, icon('check'), 'Finalizar e salvar chamada');
      actions = h('div', { class: 'chamada-barra' }, h('span', { class: 'salvo-status' }, icon('info'), 'O rascunho é guardado neste navegador até você salvar.'), saveBtn);
    }

    body.replaceChildren(...avisos,
      blocked && !roll.chamada ? null : roll.alunos.length ? h('section', { class: 'card secao' },
        h('div', { class: 'chamada-barra' },
          h('div', {}, h('h3', {}, `${roll.turma.name} · ${roll.turma.shift} — ${DIAS_LONGOS[weekday(roll.data)]}, ${fmtDate(roll.data)}`), h('small', { class: 'muted' }, `${roll.alunos.length} aluno(s) na lista · P = presente, F = falta, FJ = falta justificada`)),
          h('div', { class: 'periodo' }, allP, clear)),
        h('div', { class: 'chamada-barra' }, counterEl, busca),
        listEl, h('div', { style: { marginTop: '12px' } }, notesEl), actions)
        : h('div', { class: 'aviso aviso-info' }, icon('info'), h('div', {}, 'Esta turma não possui alunos ativos. ', h('a', { href: '#/turmas' }, 'Cadastre os alunos'), '.')),
      summaryEl, await recent());
    updateCounters();
    if (roll.chamada) {
      try { renderSummary(await api.get(`/api/chamada/${roll.chamada.id}/resumo`)); } catch { /* resumo opcional */ }
    }
  }

  async function saveNew() {
    if (counts().pend) { toast('Marque todos os alunos antes de salvar.', 'erro'); return; }
    saveBtn.disabled = true;
    try {
      const s = await api.post('/api/chamada', { class_id: Number(turma.value), date: data.value, records: records(), notes });
      localStorage.removeItem(draftKey(turma.value, data.value));
      toast(`Chamada salva: ${s.presentes} presentes, ${s.ausentes} ausentes, ${s.justificados} justificados.`);
      await load();
      summaryEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) {
      toast(e.message, 'erro');
      saveBtn.disabled = false;
      if (e.status === 409) await load();
    }
  }

  async function removeRoll() {
    const ok = await confirmar({ title: 'Excluir chamada', message: `Excluir a chamada da turma ${roll.turma.name} em ${fmtDate(roll.data)}?\n\nTodos os registros de presença e falta deste dia serão removidos das estatísticas. A exclusão fica registrada no histórico de alterações.`, confirmText: 'Excluir chamada', danger: true });
    if (!ok) return;
    try { await api.del(`/api/chamada/${roll.chamada.id}`); toast('Chamada excluída.'); await load(); } catch (e) { toast(e.message, 'erro'); }
  }

  const onBeforeUnload = (e) => { if (timer) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', onBeforeUnload);
  await load();
  return () => { window.removeEventListener('beforeunload', onBeforeUnload); flush(); };
}

/**
 * Minhas Notas — interface e persistência.
 * As regras de cálculo ficam em js/calc.js (window.NotasCalc).
 */
(function () {
  'use strict';

  const { evaluateSubject, parseGrade, formatCents, MAX_CENTS } = window.NotasCalc;

  const STORAGE_KEY = 'minhas-notas:v1';
  const NAME_MAX = 60;
  const VALUE_MAX = 10;

  // ---------------------------------------------------------------------------
  // Estado e persistência
  // ---------------------------------------------------------------------------

  const state = {
    subjects: [],
    filter: 'todas',
  };

  let storageWarned = false;

  function uid() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  /** Garante que dados vindos do localStorage ou de um backup tenham o formato esperado. */
  function sanitizeSubjects(raw) {
    const list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.subjects) ? raw.subjects : null);
    if (!list) return null;
    const seen = new Set();
    return list
      .filter((s) => s && typeof s === 'object')
      .map((s) => {
        let id = typeof s.id === 'string' && s.id ? s.id : uid();
        if (seen.has(id)) id = uid();
        seen.add(id);
        const name = (typeof s.name === 'string' ? s.name.trim() : '').slice(0, NAME_MAX) || 'Disciplina sem nome';
        const grades = (Array.isArray(s.grades) ? s.grades : []).map((g) => ({
          id: g && typeof g.id === 'string' && g.id ? g.id : uid(),
          value: String(g && g.value != null ? g.value : '').slice(0, VALUE_MAX),
        }));
        const finalExam = String(s.finalExam != null ? s.finalExam : '').slice(0, VALUE_MAX);
        return { id, name, grades, finalExam };
      });
  }

  function load() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      return sanitizeSubjects(JSON.parse(raw)) || [];
    } catch (err) {
      console.error('Não foi possível ler os dados salvos:', err);
      return [];
    }
  }

  function save() {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ version: 1, savedAt: new Date().toISOString(), subjects: state.subjects })
      );
    } catch (err) {
      console.error('Não foi possível salvar:', err);
      if (!storageWarned) {
        storageWarned = true;
        toast('Não foi possível salvar neste navegador (modo privado ou armazenamento cheio).', { error: true });
      }
    }
  }

  function findSubject(id) {
    return state.subjects.find((s) => s.id === id);
  }

  function nameExists(name, exceptId) {
    const key = name.trim().toLocaleLowerCase('pt-BR');
    return state.subjects.some((s) => s.id !== exceptId && s.name.trim().toLocaleLowerCase('pt-BR') === key);
  }

  function validateName(name, exceptId) {
    const trimmed = name.trim();
    if (!trimmed) return 'Informe o nome da disciplina.';
    if (trimmed.length > NAME_MAX) return `Use no máximo ${NAME_MAX} caracteres.`;
    if (nameExists(trimmed, exceptId)) return 'Já existe uma disciplina com esse nome.';
    return '';
  }

  // ---------------------------------------------------------------------------
  // Elementos
  // ---------------------------------------------------------------------------

  const $ = (sel, root = document) => root.querySelector(sel);
  const els = {
    subjects: $('#subjects'),
    empty: $('#empty-state'),
    addForm: $('#add-form'),
    addInput: $('#new-subject'),
    addError: $('#add-error'),
    filterInfo: $('#filter-info'),
    stats: document.querySelectorAll('.stat'),
    subjectTpl: $('#subject-template'),
    gradeTpl: $('#grade-template'),
    toasts: $('#toasts'),
    dialog: $('#confirm-dialog'),
    exportBtn: $('#export-btn'),
    importInput: $('#import-input'),
  };

  const STATUS_LABEL = {
    pendente: 'SEM NOTAS',
    aprovado: 'APROVADO!',
    'prova-final': 'PROVA FINAL!',
    reprovado: 'REPROVADO',
  };

  const FILTER_LABEL = {
    aprovado: 'aprovadas',
    'prova-final': 'em prova final',
    reprovado: 'reprovadas',
  };

  // ---------------------------------------------------------------------------
  // Renderização
  // ---------------------------------------------------------------------------

  function renderAll() {
    els.subjects.textContent = '';
    for (const subject of state.subjects) {
      els.subjects.appendChild(buildCard(subject));
    }
    updateDashboard();
    applyFilter();
  }

  function buildCard(subject) {
    const card = els.subjectTpl.content.firstElementChild.cloneNode(true);
    card.dataset.id = subject.id;
    $('.subject-name', card).textContent = subject.name;
    $('.final-input', card).value = subject.finalExam;

    const list = $('.grades', card);
    subject.grades.forEach((grade) => list.appendChild(buildGradeRow(subject, grade)));

    refreshCard(card, subject);
    return card;
  }

  function buildGradeRow(subject, grade) {
    const row = els.gradeTpl.content.firstElementChild.cloneNode(true);
    row.dataset.gradeId = grade.id;
    const input = $('.grade-input', row);
    const inputId = `g-${grade.id}`;
    input.id = inputId;
    input.value = grade.value;
    $('.grade-label', row).htmlFor = inputId;
    return row;
  }

  function cardFor(id) {
    return els.subjects.querySelector(`.card[data-id="${CSS.escape(id)}"]`);
  }

  /** Atualiza todos os valores calculados de um card sem recriar os campos (mantém o foco). */
  function refreshCard(card, subject) {
    const r = evaluateSubject(subject);
    const prevStatus = card.dataset.status;
    card.dataset.status = r.status;

    const badge = $('.badge', card);
    badge.textContent = STATUS_LABEL[r.status];
    if (prevStatus && prevStatus !== r.status) {
      badge.classList.remove('pop');
      void badge.offsetWidth; // reinicia a animação
      badge.classList.add('pop');
    }

    const avg = r.averageCents;
    const hasFinal = r.finalAverageCents != null;
    const shown = hasFinal ? r.finalAverageCents : avg;
    $('.average-label', card).textContent = hasFinal ? 'Média final' : 'Média atual';
    $('.average-value', card).textContent = shown == null ? '—' : formatCents(shown);
    $('.meter-fill', card).style.width = shown == null ? '0%' : `${(shown / MAX_CENTS) * 100}%`;

    // Avaliações: rótulos, erros e contagem
    const rows = card.querySelectorAll('.grade');
    rows.forEach((row, i) => {
      const res = r.gradeResults[i];
      $('.grade-label', row).textContent = `Avaliação ${i + 1}`;
      const input = $('.grade-input', row);
      const err = $('.grade-error', row);
      const invalid = res && res.state === 'invalid';
      input.classList.toggle('is-invalid', invalid);
      input.setAttribute('aria-invalid', invalid ? 'true' : 'false');
      err.textContent = invalid ? res.error : '';
      input.enterKeyHint = i === rows.length - 1 ? 'done' : 'next';
    });

    const countParts = [];
    if (subject.grades.length === 0) countParts.push('nenhuma avaliação');
    else countParts.push(`${r.validCount} de ${subject.grades.length} com nota`);
    if (r.emptyCount) countParts.push(`${r.emptyCount} vazia${r.emptyCount > 1 ? 's' : ''} (ignorada${r.emptyCount > 1 ? 's' : ''})`);
    if (r.invalidCount) countParts.push(`${r.invalidCount} inválida${r.invalidCount > 1 ? 's' : ''}`);
    $('.grades-count', card).textContent = countParts.join(' · ');

    // Mensagem principal
    $('.message', card).innerHTML = buildMessage(r);

    // Prova final
    const final = $('.final', card);
    const showFinal = avg != null && r.approvedBy !== 'direta' && !r.impossible;
    final.hidden = !showFinal;
    const finalInput = $('.final-input', card);
    const finalErr = $('.final-error', card);
    const finalInvalid = r.finalExam.state === 'invalid';
    finalInput.classList.toggle('is-invalid', finalInvalid);
    finalInput.setAttribute('aria-invalid', finalInvalid ? 'true' : 'false');
    finalErr.textContent = finalInvalid ? r.finalExam.error : '';

    if (showFinal) {
      $('.final-needed', card).innerHTML =
        `Nota mínima necessária: <strong>${formatCents(r.neededFinalCents)}</strong>`;
      let resultHtml = '';
      if (r.finalAverageCents != null) {
        resultHtml = `Média final: (${formatCents(avg)} + ${formatCents(r.finalExam.cents)}) ÷ 2 = ` +
          `<strong>${formatCents(r.finalAverageCents)}</strong>`;
      } else if (!finalInvalid) {
        resultHtml = 'Lance a nota da prova final quando souber o resultado.';
      }
      $('.final-result', card).innerHTML = resultHtml;
    }
  }

  function buildMessage(r) {
    const avg = r.averageCents != null ? formatCents(r.averageCents) : null;
    switch (r.status) {
      case 'pendente':
        return 'Adicione pelo menos uma nota para calcular sua média.';
      case 'aprovado':
        if (r.approvedBy === 'direta') {
          return `Parabéns! Você foi <strong>aprovado</strong> com média <strong>${avg}</strong>. Excelente trabalho, continue assim! 🎉`;
        }
        return `Você foi <strong>aprovado na prova final</strong> com média final <strong>${formatCents(r.finalAverageCents)}</strong>. Mandou bem! 🎉`;
      case 'prova-final':
        return `Sua média é <strong>${avg}</strong>, abaixo de 7,0. Você precisa tirar pelo menos ` +
          `<strong>${formatCents(r.neededFinalCents)}</strong> na prova final para ser aprovado.`;
      case 'reprovado':
        if (r.impossible) {
          return `Sua média é <strong>${avg}</strong>. Seria preciso tirar <strong>${formatCents(r.neededFinalCents)}</strong> ` +
            'na prova final, acima de 10,0 — não é mais matematicamente possível alcançar a aprovação.';
        }
        return `Média final <strong>${formatCents(r.finalAverageCents)}</strong>, abaixo de 6,0. ` +
          `Era necessário tirar pelo menos <strong>${formatCents(r.neededFinalCents)}</strong> na prova final.`;
      default:
        return '';
    }
  }

  let lastCounts = null;

  function updateDashboard() {
    const counts = { total: state.subjects.length, aprovado: 0, 'prova-final': 0, reprovado: 0 };
    for (const s of state.subjects) {
      const status = evaluateSubject(s).status;
      if (status in counts) counts[status] += 1;
    }
    for (const key of Object.keys(counts)) {
      const el = document.getElementById(`stat-${key}`);
      el.textContent = String(counts[key]);
      if (lastCounts && lastCounts[key] !== counts[key]) {
        el.classList.remove('bump');
        void el.offsetWidth;
        el.classList.add('bump');
      }
    }
    lastCounts = counts;
    els.empty.hidden = state.subjects.length > 0;
  }

  function applyFilter() {
    const filter = state.filter;
    els.stats.forEach((btn) => btn.setAttribute('aria-pressed', String(btn.dataset.filter === filter)));

    let visible = 0;
    els.subjects.querySelectorAll('.card').forEach((card) => {
      const show = filter === 'todas' || card.dataset.status === filter;
      card.hidden = !show;
      if (show) visible += 1;
    });

    if (filter === 'todas' || state.subjects.length === 0) {
      els.filterInfo.hidden = true;
    } else {
      els.filterInfo.hidden = false;
      els.filterInfo.innerHTML = '';
      const text = document.createElement('span');
      text.textContent = visible === 0
        ? `Nenhuma disciplina ${FILTER_LABEL[filter]}. `
        : `Mostrando ${visible} disciplina${visible > 1 ? 's' : ''} ${FILTER_LABEL[filter]}. `;
      const clear = document.createElement('button');
      clear.type = 'button';
      clear.textContent = 'Mostrar todas';
      clear.addEventListener('click', () => setFilter('todas'));
      els.filterInfo.append(text, clear);
    }
  }

  function setFilter(filter) {
    state.filter = state.filter === filter ? 'todas' : filter;
    applyFilter();
  }

  // ---------------------------------------------------------------------------
  // Ações
  // ---------------------------------------------------------------------------

  function addSubject(name) {
    const subject = {
      id: uid(),
      name: name.trim(),
      grades: [{ id: uid(), value: '' }],
      finalExam: '',
    };
    state.subjects.push(subject);
    save();
    if (state.filter !== 'todas') state.filter = 'todas';
    const card = buildCard(subject);
    els.subjects.appendChild(card);
    updateDashboard();
    applyFilter();
    card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    const first = $('.grade-input', card);
    if (first) first.focus({ preventScroll: true });
    toast(`Disciplina "${subject.name}" adicionada.`);
  }

  function addGrade(subject, card) {
    const grade = { id: uid(), value: '' };
    subject.grades.push(grade);
    save();
    const row = buildGradeRow(subject, grade);
    $('.grades', card).appendChild(row);
    refreshCard(card, subject);
    updateDashboard();
    $('.grade-input', row).focus();
  }

  function removeGrade(subject, card, row) {
    const idx = subject.grades.findIndex((g) => g.id === row.dataset.gradeId);
    if (idx === -1) return;
    subject.grades.splice(idx, 1);
    save();
    row.classList.add('removing');
    const done = () => {
      row.remove();
      refreshCard(card, subject);
      updateDashboard();
    };
    row.addEventListener('animationend', done, { once: true });
    setTimeout(() => row.isConnected && done(), 260); // segurança se a animação não rodar
  }

  async function deleteSubject(subject, card) {
    const ok = await confirmDialog({
      title: 'Excluir disciplina?',
      text: `"${subject.name}" e todas as suas notas serão removidas.`,
      okLabel: 'Excluir',
    });
    if (!ok) return;
    const index = state.subjects.indexOf(subject);
    if (index === -1) return;
    state.subjects.splice(index, 1);
    save();
    card.classList.add('removing');
    const finish = () => {
      card.remove();
      updateDashboard();
      applyFilter();
    };
    card.addEventListener('animationend', finish, { once: true });
    setTimeout(() => card.isConnected && finish(), 360);

    toast(`"${subject.name}" excluída.`, {
      action: 'Desfazer',
      onAction: () => {
        if (findSubject(subject.id)) return;
        state.subjects.splice(Math.min(index, state.subjects.length), 0, subject);
        save();
        renderAll();
      },
    });
  }

  function startRename(card) {
    const title = $('.subject-name', card);
    const input = $('.name-input', card);
    const subject = findSubject(card.dataset.id);
    if (!subject || !input.hidden) return;
    input.value = subject.name;
    title.hidden = true;
    input.hidden = false;
    input.focus();
    input.select();
  }

  function finishRename(card, commit) {
    const title = $('.subject-name', card);
    const input = $('.name-input', card);
    const errEl = $('.name-error', card);
    const subject = findSubject(card.dataset.id);
    if (!subject || input.hidden) return true;

    if (commit) {
      const error = validateName(input.value, subject.id);
      if (error) {
        errEl.textContent = error;
        input.classList.add('is-invalid');
        return false;
      }
      const newName = input.value.trim();
      if (newName !== subject.name) {
        subject.name = newName;
        save();
        toast('Nome atualizado.');
      }
    }
    errEl.textContent = '';
    input.classList.remove('is-invalid');
    title.textContent = subject.name;
    input.hidden = true;
    title.hidden = false;
    return true;
  }

  // ---------------------------------------------------------------------------
  // Diálogo e toasts
  // ---------------------------------------------------------------------------

  function confirmDialog({ title, text, okLabel }) {
    const dialog = els.dialog;
    if (typeof dialog.showModal !== 'function') {
      return Promise.resolve(window.confirm(`${title}\n\n${text}`));
    }
    $('#confirm-title', dialog).textContent = title;
    $('#confirm-text', dialog).textContent = text;
    $('#confirm-ok', dialog).textContent = okLabel;
    dialog.returnValue = '';
    dialog.showModal();
    return new Promise((resolve) => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok'), { once: true });
    });
  }

  // Clicar fora do diálogo o fecha
  els.dialog.addEventListener('click', (e) => {
    if (e.target === els.dialog) els.dialog.close('cancel');
  });

  function toast(message, { action, onAction, error = false, duration = 4500 } = {}) {
    const el = document.createElement('div');
    el.className = 'toast' + (error ? ' toast--error' : '');
    el.setAttribute('role', error ? 'alert' : 'status');
    const text = document.createElement('span');
    text.textContent = message;
    el.appendChild(text);

    let timer;
    const close = () => {
      clearTimeout(timer);
      el.classList.add('leaving');
      setTimeout(() => el.remove(), 250);
    };
    if (action) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = action;
      btn.addEventListener('click', () => { onAction(); close(); });
      el.appendChild(btn);
      duration = Math.max(duration, 7000);
    }
    els.toasts.appendChild(el);
    while (els.toasts.children.length > 3) els.toasts.firstElementChild.remove();
    timer = setTimeout(close, duration);
  }

  // ---------------------------------------------------------------------------
  // Eventos
  // ---------------------------------------------------------------------------

  els.addForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = els.addInput.value;
    const error = validateName(name);
    els.addError.textContent = error;
    els.addInput.classList.toggle('is-invalid', !!error);
    if (error) {
      els.addInput.focus();
      return;
    }
    els.addInput.value = '';
    addSubject(name);
  });

  els.addInput.addEventListener('input', () => {
    if (els.addError.textContent) {
      els.addError.textContent = '';
      els.addInput.classList.remove('is-invalid');
    }
  });

  els.stats.forEach((btn) => btn.addEventListener('click', () => setFilter(btn.dataset.filter)));

  // Digitação nas notas: atualização imediata dos cálculos
  els.subjects.addEventListener('input', (e) => {
    const card = e.target.closest('.card');
    if (!card) return;
    const subject = findSubject(card.dataset.id);
    if (!subject) return;

    if (e.target.classList.contains('grade-input')) {
      const row = e.target.closest('.grade');
      const grade = subject.grades.find((g) => g.id === row.dataset.gradeId);
      if (!grade) return;
      grade.value = e.target.value.slice(0, VALUE_MAX);
    } else if (e.target.classList.contains('final-input')) {
      subject.finalExam = e.target.value.slice(0, VALUE_MAX);
    } else if (e.target.classList.contains('name-input')) {
      $('.name-error', card).textContent = '';
      e.target.classList.remove('is-invalid');
      return;
    } else {
      return;
    }
    save();
    refreshCard(card, subject);
    updateDashboard();
  });

  // Ao sair do campo: padroniza o separador decimal e reaplica o filtro
  els.subjects.addEventListener('change', (e) => {
    const input = e.target;
    if (!input.classList.contains('grade-input') && !input.classList.contains('final-input')) return;
    const card = input.closest('.card');
    const subject = card && findSubject(card.dataset.id);
    if (!subject) return;
    const parsed = parseGrade(input.value);
    if (parsed.state === 'valid' || parsed.state === 'empty') {
      const normalized = input.value.trim().replace('.', ',').replace(/,$/, '');
      if (normalized !== input.value) {
        input.value = normalized;
        if (input.classList.contains('final-input')) subject.finalExam = normalized;
        else {
          const grade = subject.grades.find((g) => g.id === input.closest('.grade').dataset.gradeId);
          if (grade) grade.value = normalized;
        }
        save();
      }
    }
    applyFilter();
  });

  els.subjects.addEventListener('click', (e) => {
    const card = e.target.closest('.card');
    if (!card) return;
    const subject = findSubject(card.dataset.id);
    if (!subject) return;

    if (e.target.closest('.subject-name')) {
      startRename(card);
      return;
    }
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    switch (btn.dataset.action) {
      case 'rename':
        if ($('.name-input', card).hidden) startRename(card);
        else finishRename(card, true);
        break;
      case 'delete':
        deleteSubject(subject, card);
        break;
      case 'add-grade':
        addGrade(subject, card);
        break;
      case 'remove-grade':
        removeGrade(subject, card, btn.closest('.grade'));
        break;
    }
  });

  // Evita que o "blur" do campo de nome feche a edição antes do clique no lápis ser processado
  els.subjects.addEventListener('pointerdown', (e) => {
    if (e.target.closest('[data-action="rename"]')) e.preventDefault();
  });

  els.subjects.addEventListener('keydown', (e) => {
    const card = e.target.closest('.card');
    if (!card) return;

    if (e.target.classList.contains('name-input')) {
      if (e.key === 'Enter') { e.preventDefault(); finishRename(card, true); }
      else if (e.key === 'Escape') { e.preventDefault(); finishRename(card, false); }
      return;
    }

    // Enter numa nota pula para a próxima (ou cria uma nova na última)
    if (e.key === 'Enter' && e.target.classList.contains('grade-input')) {
      e.preventDefault();
      const inputs = Array.from(card.querySelectorAll('.grade-input'));
      const i = inputs.indexOf(e.target);
      if (i < inputs.length - 1) inputs[i + 1].focus();
      else if (e.target.value.trim() !== '') {
        const subject = findSubject(card.dataset.id);
        if (subject) addGrade(subject, card);
      } else e.target.blur();
    }
  });

  els.subjects.addEventListener('focusout', (e) => {
    if (!e.target.classList.contains('name-input')) return;
    const card = e.target.closest('.card');
    // Ao sair do campo: salva se válido, senão descarta a edição
    if (!finishRename(card, true)) finishRename(card, false);
  });

  // Exportar / importar backup
  els.exportBtn.addEventListener('click', () => {
    const data = JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), subjects: state.subjects }, null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `minhas-notas-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('Backup exportado.');
  });

  els.importInput.addEventListener('change', async () => {
    const file = els.importInput.files && els.importInput.files[0];
    els.importInput.value = '';
    if (!file) return;
    let subjects;
    try {
      subjects = sanitizeSubjects(JSON.parse(await file.text()));
    } catch (_) {
      subjects = null;
    }
    if (!subjects) {
      toast('Arquivo inválido. Selecione um backup exportado por este sistema.', { error: true });
      return;
    }
    if (state.subjects.length > 0) {
      const ok = await confirmDialog({
        title: 'Importar backup?',
        text: `As ${state.subjects.length} disciplina(s) atuais serão substituídas pelas ${subjects.length} do arquivo.`,
        okLabel: 'Importar',
      });
      if (!ok) return;
    }
    state.subjects = subjects;
    state.filter = 'todas';
    save();
    renderAll();
    toast(`${subjects.length} disciplina(s) importada(s).`);
  });

  // Sincroniza alterações feitas em outra aba
  window.addEventListener('storage', (e) => {
    if (e.key !== STORAGE_KEY) return;
    state.subjects = load();
    renderAll();
  });

  // ---------------------------------------------------------------------------
  // Início
  // ---------------------------------------------------------------------------

  state.subjects = load();
  renderAll();
})();

/* Utilitários de interface: DOM, ícones, formatação, datas, modais, avisos, tabelas e gráficos. */

// Permite passar null/false para replaceChildren/append (renderização condicional) sem gerar o texto "null".
for (const fn of ['replaceChildren', 'append']) {
  const orig = Element.prototype[fn];
  Element.prototype[fn] = function patched(...nodes) { return orig.apply(this, nodes.flat().filter((n) => n !== null && n !== undefined && n !== false)); };
}

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const P = (d) => `<path d="${d}"/>`;
const ICONS = {
  painel: P('M3 13h8V3H3zM13 21h8V11h-8zM3 21h8v-6H3zM13 3v6h8V3z'),
  chamada: P('M9 11l3 3L22 4') + P('M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11'),
  turmas: P('M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2') + '<circle cx="9" cy="7" r="4"/>' + P('M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75'),
  ranking: P('M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3'),
  estatisticas: P('M3 3v18h18') + P('M7 15l4-4 3 3 5-6'),
  calendario: '<rect x="3" y="4" width="18" height="18" rx="2"/>' + P('M16 2v4M8 2v4M3 10h18'),
  relatorios: P('M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z') + P('M14 2v6h6M16 13H8M16 17H8M10 9H8'),
  assistente: P('M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z') + P('M8 10h.01M12 10h.01M16 10h.01'),
  admin: '<circle cx="12" cy="12" r="3"/>' + P('M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z'),
  menu: P('M3 12h18M3 6h18M3 18h18'),
  sair: P('M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9'),
  mais: P('M12 5v14M5 12h14'),
  editar: P('M12 20h9') + P('M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z'),
  lixo: P('M3 6h18M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2'),
  transferir: P('M17 1l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3'),
  arquivo: P('M21 8v13H3V8M1 3h22v5H1zM10 12h4'),
  pdf: P('M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z') + P('M14 2v6h6M9 15h6'),
  excel: '<rect x="3" y="3" width="18" height="18" rx="2"/>' + P('M3 9h18M3 15h18M9 3v18'),
  enviar: P('M22 2L11 13M22 2l-7 20-4-9-9-4z'),
  esquerda: P('M15 18l-6-6 6-6'),
  direita: P('M9 18l6-6-6-6'),
  check: P('M20 6L9 17l-5-5'),
  x: P('M18 6L6 18M6 6l12 12'),
  alerta: P('M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0zM12 9v4M12 17h.01'),
  info: '<circle cx="12" cy="12" r="10"/>' + P('M12 16v-4M12 8h.01'),
  usuario: P('M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2') + '<circle cx="12" cy="7" r="4"/>',
  escola: P('M22 10L12 5 2 10l10 5 10-5z') + P('M6 12v5c3 3 9 3 12 0v-5'),
  presente: '<circle cx="12" cy="12" r="10"/>' + P('M8 12l3 3 5-6'),
  ausente: '<circle cx="12" cy="12" r="10"/>' + P('M15 9l-6 6M9 9l6 6'),
  relogio: '<circle cx="12" cy="12" r="10"/>' + P('M12 6v6l4 2'),
  download: P('M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3'),
  upload: P('M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12'),
  busca: '<circle cx="11" cy="11" r="8"/>' + P('M21 21l-4.35-4.35'),
};
export function icon(name, cls = '') {
  const span = document.createElement('span');
  span.className = `ico ${cls}`;
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ''}</svg>`;
  return span;
}

/* ------------------------------ formatação ------------------------------ */
export const fmtNum = (n, d = 0) => (n === null || n === undefined || Number.isNaN(n) ? '—' : Number(n).toLocaleString('pt-BR', { maximumFractionDigits: d === 0 ? 2 : d, minimumFractionDigits: 0 }));
export const fmtPct = (n) => (n === null || n === undefined ? '—' : `${Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`);
export const fmtDate = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '');
export const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
export const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
export const DIAS_LONGOS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
export const STATUS_LABEL = { P: 'Presente', A: 'Ausente', J: 'Justificado' };
export const EVENT_LABEL = { feriado: 'Feriado', ferias: 'Férias', recesso: 'Recesso', sem_aula: 'Sem aula', evento: 'Evento' };

/* ------------------------------ datas ------------------------------ */
const toUTC = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const iso = (d) => d.toISOString().slice(0, 10);
export const addDays = (s, n) => { const d = toUTC(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
export const weekday = (s) => toUTC(s).getUTCDay();
export const weekStart = (s) => { const w = weekday(s); return addDays(s, w === 0 ? -6 : 1 - w); };
export const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
export const monthEnd = (s) => `${s.slice(0, 8)}${String(daysInMonth(+s.slice(0, 4), +s.slice(5, 7))).padStart(2, '0')}`;

/** Converte {period, ref, from, to} em intervalo. */
export function resolvePeriod(f) {
  const ref = f.ref;
  if (f.period === 'dia') return { from: ref, to: ref, label: fmtDate(ref) };
  if (f.period === 'semana') { const a = weekStart(ref); return { from: a, to: addDays(a, 6), label: `${fmtDate(a)} a ${fmtDate(addDays(a, 6))}` }; }
  if (f.period === 'mes') return { from: `${ref.slice(0, 8)}01`, to: monthEnd(ref), label: `${MESES[+ref.slice(5, 7) - 1]} de ${ref.slice(0, 4)}` };
  if (f.period === 'ano') return { from: `${ref.slice(0, 4)}-01-01`, to: `${ref.slice(0, 4)}-12-31`, label: `Ano de ${ref.slice(0, 4)}` };
  let a = f.from || ref; let b = f.to || ref;
  if (a > b) [a, b] = [b, a];
  return { from: a, to: b, label: a === b ? fmtDate(a) : `${fmtDate(a)} a ${fmtDate(b)}` };
}

/* ------------------------------ avisos e modais ------------------------------ */
export function toast(message, type = 'ok', ms = 3800) {
  let box = document.getElementById('toasts');
  if (!box) { box = h('div', { id: 'toasts', role: 'status', 'aria-live': 'polite' }); document.body.append(box); }
  const t = h('div', { class: `toast toast-${type}` }, icon(type === 'erro' ? 'alerta' : type === 'info' ? 'info' : 'check'), h('span', {}, message));
  box.append(t);
  setTimeout(() => { t.classList.add('sai'); setTimeout(() => t.remove(), 300); }, ms);
}

export function modal({ title, body, actions = [], wide = false, onClose }) {
  const prevFocus = document.activeElement;
  const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); if (onClose) onClose(); if (prevFocus && prevFocus.focus) prevFocus.focus(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const footer = h('div', { class: 'modal-acoes' }, actions.map((a) => h('button', {
    class: `btn ${a.class || ''}`, type: a.type || 'button',
    onclick: async (e) => { if (a.onClick) { const r = await a.onClick(e); if (r === false) return; } close(); },
  }, a.label)));
  const box = h('div', { class: `modal ${wide ? 'modal-largo' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('div', { class: 'modal-topo' }, h('h2', {}, title), h('button', { class: 'btn-icone', 'aria-label': 'Fechar', onclick: close }, icon('x'))),
    h('div', { class: 'modal-corpo' }, body), footer);
  const overlay = h('div', { class: 'overlay', onmousedown: (e) => { if (e.target === overlay) close(); } }, box);
  document.body.append(overlay);
  document.addEventListener('keydown', onKey);
  setTimeout(() => { const f = box.querySelector('input,select,textarea,button.btn-primario'); if (f) f.focus(); }, 30);
  return { close, box };
}

export function confirmar({ title = 'Confirmar', message, confirmText = 'Confirmar', danger = false }) {
  return new Promise((resolve) => {
    let ok = false;
    modal({
      title, body: h('p', { class: 'confirm-msg' }, message),
      actions: [{ label: 'Cancelar', class: 'btn-sec' }, { label: confirmText, class: danger ? 'btn-perigo' : 'btn-primario', onClick: () => { ok = true; } }],
      onClose: () => resolve(ok),
    });
  });
}

/** Formulário em modal. fields: [{name, label, type, options, value, required, placeholder, hint}] */
export function formModal({ title, fields, submitText = 'Salvar', onSubmit }) {
  const form = h('form', { class: 'form', novalidate: true });
  const err = h('div', { class: 'form-erro', role: 'alert' });
  for (const f of fields) {
    let input;
    if (f.type === 'select') {
      input = h('select', { name: f.name, id: `f-${f.name}`, required: f.required }, f.options.map((o) => h('option', { value: o.value, selected: String(o.value) === String(f.value ?? '') }, o.label)));
    } else if (f.type === 'textarea') {
      input = h('textarea', { name: f.name, id: `f-${f.name}`, rows: f.rows || 6, placeholder: f.placeholder || '' }, f.value || '');
    } else {
      input = h('input', { name: f.name, id: `f-${f.name}`, type: f.type || 'text', value: f.value ?? '', required: f.required, placeholder: f.placeholder || '', autocomplete: f.autocomplete || 'off', min: f.min, max: f.max });
    }
    form.append(h('label', { class: 'campo', for: `f-${f.name}` }, h('span', {}, f.label, f.required ? h('em', {}, ' *') : null), input, f.hint ? h('small', {}, f.hint) : null));
  }
  form.append(err);
  let m;
  const submit = async () => {
    const data = Object.fromEntries(new FormData(form).entries());
    err.textContent = '';
    try { await onSubmit(data); m.close(); } catch (e) { err.textContent = e.message; }
    return false;
  };
  form.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
  m = modal({ title, body: form, actions: [{ label: 'Cancelar', class: 'btn-sec' }, { label: submitText, class: 'btn-primario', onClick: submit }] });
  return m;
}

/* ------------------------------ tabelas ------------------------------ */
/**
 * columns: [{key, label, align, format: 'pct'|'num'|'date'|fn, sortable}]
 * opts: { empty, onRow, maxRows, rowClass }
 */
export function table(columns, rows, opts = {}) {
  let sortKey = opts.sortKey || null; let dir = opts.sortDir || 1;
  const wrap = h('div', { class: 'tabela-wrap' });
  const fmt = (c, r) => {
    const v = r[c.key];
    if (typeof c.format === 'function') return c.format(v, r);
    if (c.format === 'pct') return fmtPct(v);
    if (c.format === 'num') return fmtNum(v);
    if (c.format === 'date') return fmtDate(v);
    return v ?? '';
  };
  const render = () => {
    wrap.innerHTML = '';
    if (!rows.length) { wrap.append(h('div', { class: 'vazio' }, opts.empty || 'Nenhum registro encontrado.')); return; }
    let data = rows;
    if (sortKey) {
      data = [...rows].sort((a, b) => {
        const x = a[sortKey]; const y = b[sortKey];
        if (typeof x === 'number' || typeof y === 'number') return ((x ?? -Infinity) - (y ?? -Infinity)) * dir;
        return String(x ?? '').localeCompare(String(y ?? ''), 'pt-BR') * dir;
      });
    }
    const shown = opts.maxRows ? data.slice(0, opts.maxRows) : data;
    const thead = h('thead', {}, h('tr', {}, columns.map((c) => {
      const th = h('th', { class: c.align === 'right' ? 'dir' : c.align === 'center' ? 'centro' : '', scope: 'col' }, c.label);
      if (c.sortable !== false && c.key) {
        th.classList.add('ordenavel');
        th.tabIndex = 0;
        if (sortKey === c.key) th.append(h('span', { class: 'seta' }, dir > 0 ? ' ▲' : ' ▼'));
        const sort = () => { if (sortKey === c.key) dir = -dir; else { sortKey = c.key; dir = typeof rows[0][c.key] === 'number' ? -1 : 1; } render(); };
        th.addEventListener('click', sort);
        th.addEventListener('keydown', (e) => { if (e.key === 'Enter') sort(); });
      }
      return th;
    })));
    const tbody = h('tbody', {}, shown.map((r) => {
      const tr = h('tr', { class: opts.rowClass ? opts.rowClass(r) || '' : '' }, columns.map((c) => {
        const v = fmt(c, r);
        return h('td', { class: c.align === 'right' ? 'dir' : c.align === 'center' ? 'centro' : '', 'data-label': c.label }, v instanceof Node ? v : String(v));
      }));
      if (opts.onRow) { tr.classList.add('clicavel'); tr.addEventListener('click', () => opts.onRow(r)); }
      return tr;
    }));
    wrap.append(h('table', { class: opts.compact ? 'tabela' : 'tabela responsiva' }, thead, tbody));
    if (opts.maxRows && data.length > opts.maxRows) wrap.append(h('div', { class: 'tabela-rodape' }, `Mostrando ${opts.maxRows} de ${data.length}.`));
  };
  render();
  return wrap;
}

/* ------------------------------ gráficos ------------------------------ */
export const CORES = { presenca: '#257de0', falta: '#f47230', justificada: '#00b894', serie: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'] };
const charts = new Set();
export function destroyCharts() { for (const c of charts) c.destroy(); charts.clear(); }

export function chart(canvas, config) {
  if (!window.Chart) { canvas.replaceWith(h('div', { class: 'vazio' }, 'Biblioteca de gráficos não carregada.')); return null; }
  const C = window.Chart;
  C.defaults.font.family = getComputedStyle(document.body).fontFamily;
  C.defaults.color = '#5b6675';
  const base = {
    responsive: true, maintainAspectRatio: false, animation: { duration: 250 },
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { position: 'bottom', labels: { boxWidth: 12, boxHeight: 12, usePointStyle: true, pointStyle: 'rectRounded' } },
      tooltip: { callbacks: {} },
    },
  };
  if (config.type !== 'doughnut') {
    base.scales = {
      x: { grid: { display: false }, ticks: { maxRotation: 45, autoSkip: true } },
      y: { beginAtZero: true, grid: { color: '#eef1f5' }, border: { display: false }, ticks: { precision: 0 } },
    };
  }
  const opts = deepMerge(base, config.options || {});
  const c = new C(canvas, { ...config, options: opts });
  charts.add(c);
  return c;
}
function deepMerge(a, b) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object' ? deepMerge(a[k], v) : v;
  return out;
}
export function barDataset(label, data, color, extra = {}) {
  return { label, data, backgroundColor: color, borderRadius: 4, borderSkipped: 'start', maxBarThickness: 36, ...extra };
}
export function lineDataset(label, data, color, extra = {}) {
  return { label, data, borderColor: color, backgroundColor: color, borderWidth: 2, pointRadius: data.length > 40 ? 0 : 3, pointHoverRadius: 5, tension: 0.25, ...extra };
}

/** Cartão de gráfico com alternância para tabela (acessibilidade). */
export function chartCard(title, buildChart, tableData, extraClass = '') {
  const canvas = h('canvas', { role: 'img', 'aria-label': title });
  const box = h('div', { class: 'grafico-box' }, canvas);
  const tbl = h('div', { class: 'grafico-tabela', hidden: true });
  const toggle = h('button', { class: 'btn-link', type: 'button' }, 'Ver tabela');
  toggle.addEventListener('click', () => {
    const showTable = tbl.hidden;
    tbl.hidden = !showTable; box.hidden = showTable;
    toggle.textContent = showTable ? 'Ver gráfico' : 'Ver tabela';
    if (showTable && !tbl.childNodes.length && tableData) tbl.append(table(tableData.columns, tableData.rows));
  });
  const card = h('section', { class: `card ${extraClass}` }, h('div', { class: 'card-topo' }, h('h3', {}, title), tableData ? toggle : null), box, tbl);
  requestAnimationFrame(() => buildChart(canvas));
  return card;
}

/* ------------------------------ download ------------------------------ */
export async function download(url, fallbackName) {
  const res = await fetch(url, { credentials: 'same-origin' });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || 'Falha ao gerar o arquivo.');
  }
  const blob = await res.blob();
  const cd = res.headers.get('Content-Disposition') || '';
  const m = cd.match(/filename="([^"]+)"/);
  const a = h('a', { href: URL.createObjectURL(blob), download: m ? m[1] : fallbackName });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** Markdown simples e seguro (sem HTML do usuário): negrito, itálico, listas, títulos, tabelas. */
export function markdown(text) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/(^|[\s(])_(.+?)_(?=[\s).,;:!?]|$)/g, '$1<em>$2</em>').replace(/`(.+?)`/g, '<code>$1</code>');
  const lines = String(text || '').split('\n');
  let html = ''; let list = null; let i = 0;
  const closeList = () => { if (list) { html += `</${list}>`; list = null; } };
  while (i < lines.length) {
    const l = lines[i];
    if (/^\s*\|.*\|\s*$/.test(l) && i + 1 < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
      closeList();
      const cells = (row) => row.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      html += '<div class="tabela-wrap"><table class="tabela"><thead><tr>' + cells(l).map((c) => `<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>';
      i += 2;
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) { html += '<tr>' + cells(lines[i]).map((c) => `<td>${inline(c)}</td>`).join('') + '</tr>'; i++; }
      html += '</tbody></table></div>';
      continue;
    }
    let m;
    if ((m = l.match(/^\s*[-*•]\s+(.*)$/))) { if (list !== 'ul') { closeList(); html += '<ul>'; list = 'ul'; } html += `<li>${inline(m[1])}</li>`; }
    else if ((m = l.match(/^\s*\d+[.)]\s+(.*)$/))) { if (list !== 'ol') { closeList(); html += '<ol>'; list = 'ol'; } html += `<li>${inline(m[1])}</li>`; }
    else if ((m = l.match(/^#{1,4}\s+(.*)$/))) { closeList(); html += `<h4>${inline(m[1])}</h4>`; }
    else if (!l.trim()) { closeList(); }
    else { closeList(); html += `<p>${inline(l)}</p>`; }
    i++;
  }
  closeList();
  return html;
}

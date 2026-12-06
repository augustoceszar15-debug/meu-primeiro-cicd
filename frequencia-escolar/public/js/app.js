/* Aplicação: autenticação, layout, navegação e estado compartilhado. */
import { api, setUnauthorizedHandler } from './api.js';
import { h, icon, toast, destroyCharts, resolvePeriod, fmtDate, formModal } from './ui.js';

export const state = {
  me: null,
  hoje: null,
  // Filtro global de período (compartilhado entre Painel, Ranking, Estatísticas, Relatórios e o Assistente IA)
  filtro: null,
  turmas: [],
};

export const can = (p) => !!state.me && state.me.permissoes.includes(p);

const ROUTES = [
  { path: 'painel', label: 'Painel', icon: 'painel', mod: () => import('./views/dashboard.js') },
  { path: 'chamada', label: 'Realizar chamada', icon: 'chamada', mod: () => import('./views/chamada.js') },
  { path: 'turmas', label: 'Turmas e alunos', icon: 'turmas', mod: () => import('./views/turmas.js') },
  { path: 'ranking', label: 'Ranking de faltas', icon: 'ranking', mod: () => import('./views/ranking.js') },
  { path: 'estatisticas', label: 'Estatísticas e médias', icon: 'estatisticas', mod: () => import('./views/estatisticas.js') },
  { path: 'calendario', label: 'Calendário escolar', icon: 'calendario', mod: () => import('./views/calendario.js') },
  { path: 'relatorios', label: 'Relatórios', icon: 'relatorios', mod: () => import('./views/relatorios.js') },
  { path: 'assistente', label: 'Assistente IA', icon: 'assistente', perm: 'ia', mod: () => import('./views/assistente.js') },
  { path: 'admin', label: 'Administração', icon: 'admin', mod: () => import('./views/admin.js') },
];

const raiz = document.getElementById('raiz');
let cleanup = null;

/* ------------------------------ telas de acesso ------------------------------ */

function authShell(title, subtitle, form) {
  raiz.innerHTML = '';
  raiz.append(h('div', { class: 'acesso' },
    h('div', { class: 'acesso-card' },
      h('div', { class: 'acesso-marca' }, icon('escola'), h('div', {}, h('strong', {}, 'Frequência Escolar'), h('small', {}, 'Controle de chamadas e faltas'))),
      h('h1', {}, title), subtitle ? h('p', { class: 'muted' }, subtitle) : null, form)));
}

function loginScreen(msg) {
  const err = h('div', { class: 'form-erro', role: 'alert' }, msg || '');
  const form = h('form', { class: 'form' },
    h('label', { class: 'campo' }, h('span', {}, 'Usuário'), h('input', { name: 'username', autocomplete: 'username', required: true })),
    h('label', { class: 'campo' }, h('span', {}, 'Senha'), h('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true })),
    err, h('button', { class: 'btn btn-primario btn-bloco', type: 'submit' }, 'Entrar'));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.textContent = '';
    const d = Object.fromEntries(new FormData(form).entries());
    try { await api.post('/api/login', d); await start(); } catch (ex) { err.textContent = ex.message; }
  });
  authShell('Entrar', 'Acesso restrito a funcionários autorizados.', form);
  form.querySelector('input').focus();
}

function setupScreen() {
  const err = h('div', { class: 'form-erro', role: 'alert' });
  const form = h('form', { class: 'form' },
    h('label', { class: 'campo' }, h('span', {}, 'Nome da escola'), h('input', { name: 'escola', placeholder: 'Ex.: E. E. Professor João da Silva' })),
    h('label', { class: 'campo' }, h('span', {}, 'Seu nome'), h('input', { name: 'name', required: true })),
    h('label', { class: 'campo' }, h('span', {}, 'Usuário (login)'), h('input', { name: 'username', required: true, autocomplete: 'username', placeholder: 'ex.: secretaria' })),
    h('label', { class: 'campo' }, h('span', {}, 'Senha'), h('input', { name: 'password', type: 'password', required: true, autocomplete: 'new-password' }), h('small', {}, 'Mínimo de 8 caracteres, com letras e números.')),
    h('label', { class: 'campo' }, h('span', {}, 'Confirme a senha'), h('input', { name: 'password2', type: 'password', required: true, autocomplete: 'new-password' })),
    err, h('button', { class: 'btn btn-primario btn-bloco', type: 'submit' }, 'Criar administrador e começar'));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(form).entries());
    if (d.password !== d.password2) { err.textContent = 'As senhas não conferem.'; return; }
    try { await api.post('/api/setup', d); toast('Sistema configurado!'); await start(); } catch (ex) { err.textContent = ex.message; }
  });
  authShell('Primeiro acesso', 'Crie a conta de administrador. Ela poderá cadastrar outros usuários depois.', form);
}

/* ------------------------------ layout ------------------------------ */

function layout() {
  const nav = h('nav', { class: 'menu', 'aria-label': 'Menu principal' },
    ROUTES.filter((r) => !r.perm || can(r.perm)).map((r) => h('a', { href: `#/${r.path}`, class: 'menu-item', dataset: { rota: r.path } }, icon(r.icon), h('span', {}, r.label))));
  const sidebar = h('aside', { class: 'lateral', id: 'lateral' },
    h('div', { class: 'marca' }, icon('escola'), h('div', {}, h('strong', {}, 'Frequência Escolar'), h('small', {}, state.me.escola || 'Gestão de chamadas'))),
    nav,
    h('div', { class: 'lateral-rodape' },
      h('div', { class: 'usuario-info' }, icon('usuario'), h('div', {}, h('strong', {}, state.me.usuario.name), h('small', {}, state.me.usuario.perfil))),
      h('button', { class: 'btn-icone', title: 'Alterar minha senha', 'aria-label': 'Alterar minha senha', onclick: changePassword }, icon('editar')),
      h('button', { class: 'btn-icone', title: 'Sair', 'aria-label': 'Sair', onclick: logout }, icon('sair'))));
  const backdrop = h('div', { class: 'lateral-fundo', onclick: () => document.body.classList.remove('menu-aberto') });
  const top = h('header', { class: 'topo' },
    h('button', { class: 'btn-icone so-mobile', 'aria-label': 'Abrir menu', onclick: () => document.body.classList.toggle('menu-aberto') }, icon('menu')),
    h('h1', { id: 'titulo-pagina' }, ''),
    h('div', { class: 'topo-direita' }, h('span', { class: 'chip' }, icon('relogio'), `Hoje: ${fmtDate(state.hoje)}`)));
  const main = h('main', { id: 'conteudo', class: 'conteudo', tabindex: '-1' });
  raiz.innerHTML = '';
  raiz.append(h('div', { class: 'app' }, sidebar, backdrop, h('div', { class: 'principal' }, top, main)));
}

async function changePassword() {
  formModal({
    title: 'Alterar minha senha',
    fields: [
      { name: 'atual', label: 'Senha atual', type: 'password', required: true, autocomplete: 'current-password' },
      { name: 'nova', label: 'Nova senha', type: 'password', required: true, autocomplete: 'new-password', hint: 'Mínimo de 8 caracteres, com letras e números.' },
      { name: 'nova2', label: 'Confirme a nova senha', type: 'password', required: true, autocomplete: 'new-password' },
    ],
    onSubmit: async (d) => {
      if (d.nova !== d.nova2) throw new Error('As senhas não conferem.');
      await api.put('/api/me/senha', d);
      toast('Senha alterada.');
    },
  });
}

async function logout() {
  await api.post('/api/logout').catch(() => {});
  state.me = null;
  location.hash = '';
  loginScreen();
}

/* ------------------------------ roteamento ------------------------------ */

async function route() {
  if (!state.me) return;
  const [path, query] = (location.hash.replace(/^#\/?/, '') || 'painel').split('?');
  const r = ROUTES.find((x) => x.path === path && (!x.perm || can(x.perm))) || ROUTES[0];
  document.body.classList.remove('menu-aberto');
  document.querySelectorAll('.menu-item').forEach((a) => a.classList.toggle('ativo', a.dataset.rota === r.path));
  document.getElementById('titulo-pagina').textContent = r.label;
  document.title = `${r.label} · Frequência Escolar`;
  if (typeof cleanup === 'function') { try { cleanup(); } catch { /* ignora */ } }
  cleanup = null;
  destroyCharts();
  const main = document.getElementById('conteudo');
  main.innerHTML = '';
  main.append(h('div', { class: 'carregando' }, 'Carregando…'));
  try {
    const mod = await r.mod();
    main.innerHTML = '';
    cleanup = await mod.render(main, { params: new URLSearchParams(query || '') });
  } catch (e) {
    main.innerHTML = '';
    main.append(h('div', { class: 'card erro-card' }, icon('alerta'), h('p', {}, e.message || 'Erro ao carregar a página.')));
  }
  main.focus({ preventScroll: true });
}

export function navigate(path) { location.hash = `#/${path}`; }

export async function loadClasses(all = false) {
  state.turmas = await api.get('/api/turmas', all ? { all: '1' } : {});
  return state.turmas;
}

/* ------------------------------ componentes compartilhados ------------------------------ */

/** Seletor de período (dia/semana/mês/ano/personalizado). onChange recebe {period, ref, from, to, range}. */
export function periodPicker(onChange, opts = {}) {
  const f = { ...(state.filtro || { period: opts.default || 'mes', ref: state.hoje, from: state.hoje, to: state.hoje }) };
  if (opts.force) Object.assign(f, opts.force);
  const sel = h('select', { 'aria-label': 'Tipo de período' },
    [['dia', 'Dia'], ['semana', 'Semana'], ['mes', 'Mês'], ['ano', 'Ano'], ['personalizado', 'Personalizado']].map(([v, l]) => h('option', { value: v, selected: f.period === v }, l)));
  const ref = h('input', { type: 'date', value: f.ref, 'aria-label': 'Data de referência' });
  const from = h('input', { type: 'date', value: f.from || f.ref, 'aria-label': 'Data inicial' });
  const to = h('input', { type: 'date', value: f.to || f.ref, 'aria-label': 'Data final' });
  const label = h('span', { class: 'periodo-rotulo' });
  const custom = h('span', { class: 'periodo-custom' }, from, h('span', {}, 'até'), to);
  const prev = h('button', { class: 'btn-icone', type: 'button', 'aria-label': 'Período anterior', title: 'Período anterior' }, icon('esquerda'));
  const next = h('button', { class: 'btn-icone', type: 'button', 'aria-label': 'Próximo período', title: 'Próximo período' }, icon('direita'));
  const todayBtn = h('button', { class: 'btn btn-sec btn-peq', type: 'button' }, 'Hoje');

  // fromUser: só compartilha o filtro com as outras telas (e com o Assistente IA) quando o usuário o altera.
  const emit = (fromUser = true) => {
    f.period = sel.value; f.ref = ref.value || state.hoje; f.from = from.value; f.to = to.value;
    const isCustom = f.period === 'personalizado';
    custom.hidden = !isCustom; ref.hidden = isCustom; prev.hidden = isCustom; next.hidden = isCustom;
    const range = resolvePeriod(f);
    label.textContent = range.label;
    if (fromUser) state.filtro = { ...f };
    onChange({ ...f, range });
  };
  const shift = (dir) => {
    const r = ref.value || state.hoje;
    const d = new Date(`${r}T12:00:00Z`);
    if (sel.value === 'dia') d.setUTCDate(d.getUTCDate() + dir);
    if (sel.value === 'semana') d.setUTCDate(d.getUTCDate() + 7 * dir);
    if (sel.value === 'mes') { d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + dir); }
    if (sel.value === 'ano') d.setUTCFullYear(d.getUTCFullYear() + dir);
    ref.value = d.toISOString().slice(0, 10);
    emit();
  };
  sel.addEventListener('change', () => {
    if (sel.value === 'personalizado') { const r = resolvePeriod({ ...f, period: f.period === 'personalizado' ? 'mes' : f.period, ref: ref.value }); from.value = r.from; to.value = r.to; }
    emit();
  });
  [ref, from, to].forEach((i) => i.addEventListener('change', () => emit()));
  prev.addEventListener('click', () => shift(-1));
  next.addEventListener('click', () => shift(1));
  todayBtn.addEventListener('click', () => { ref.value = state.hoje; if (sel.value === 'personalizado') sel.value = 'dia'; emit(); });
  const el = h('div', { class: 'periodo' }, sel, prev, ref, next, custom, todayBtn, label);
  return { el, emit: () => emit(false), get: () => ({ ...f, range: resolvePeriod(f) }) };
}

export function classSelect({ all = true, allLabel = 'Todas as turmas', value = '', includeArchived = false } = {}) {
  const list = state.turmas.filter((t) => includeArchived || !t.archived);
  return h('select', { 'aria-label': 'Turma' },
    all ? h('option', { value: '' }, allLabel) : null,
    list.map((t) => h('option', { value: t.id, selected: String(value) === String(t.id) }, `${t.name}${t.shift ? ` · ${t.shift}` : ''}${t.archived ? ' (arquivada)' : ''}`)));
}

export function shiftSelect(value = '') {
  return h('select', { 'aria-label': 'Turno' }, h('option', { value: '' }, 'Todos os turnos'), state.me.turnos.map((t) => h('option', { value: t, selected: t === value }, t)));
}

/* ------------------------------ início ------------------------------ */

async function start() {
  try {
    const me = await api.get('/api/me');
    state.me = me; state.hoje = me.hoje;
    await loadClasses(true).catch(() => []);
    layout();
    await route();
  } catch (e) {
    if (e.status === 401) loginScreen();
    else raiz.replaceChildren(h('div', { class: 'carregando' }, e.message));
  }
}

async function boot() {
  setUnauthorizedHandler(() => { if (state.me) { state.me = null; loginScreen('Sua sessão expirou. Entre novamente.'); } });
  window.addEventListener('hashchange', route);
  try {
    const s = await api.get('/api/setup');
    if (s.precisaConfigurar) return setupScreen();
  } catch (e) {
    raiz.replaceChildren(h('div', { class: 'carregando' }, e.message));
    return;
  }
  await start();
}

boot();

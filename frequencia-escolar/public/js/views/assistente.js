/* Assistente IA — chat com análise dos dados reais da escola. */
import { api } from '../api.js';
import { state } from '../app.js';
import { h, icon, toast, confirmar, markdown, table, chart, CORES, barDataset, lineDataset, download, resolvePeriod } from '../ui.js';

const SUGESTOES = [
  'Como está a frequência da escola neste mês?',
  'Quais são os cinco alunos com maior quantidade de faltas?',
  'Qual turma apresenta o maior número de faltas este ano?',
  'Quantos alunos faltaram ontem?',
  'Compare esta semana com a semana anterior',
  'Quais alunos apresentam um padrão recorrente de faltas?',
  'Nossa frequência melhorou ou piorou nos últimos três meses?',
  'Qual foi o mês com maior quantidade de ausências?',
  'Qual foi a média de faltas por dia?',
  'Faça uma análise geral da frequência escolar',
];

function renderBlock(b) {
  if (b.type === 'kpis') {
    return h('div', { class: 'card' }, h('div', { class: 'card-topo' }, h('h3', {}, b.title)),
      h('div', { class: 'msg-kpis' }, b.items.map((i) => h('div', {}, h('strong', {}, i.value), h('span', {}, i.label)))));
  }
  if (b.type === 'table') {
    return h('div', { class: 'card' }, h('div', { class: 'card-topo' }, h('h3', {}, b.title)), table(b.columns, b.rows, { maxRows: 25, compact: b.columns.length <= 4 }));
  }
  if (b.type === 'chart') {
    const canvas = h('canvas', { role: 'img', 'aria-label': b.title });
    const colors = [CORES.falta, CORES.justificada, CORES.presenca, ...CORES.serie.slice(3)];
    const single = b.series.length === 1 && /freq/i.test(b.series[0].label) ? [CORES.presenca] : colors;
    requestAnimationFrame(() => chart(canvas, {
      type: b.chart,
      data: { labels: b.labels, datasets: b.series.map((s, i) => (b.chart === 'line' ? lineDataset(s.label, s.data, single[i]) : barDataset(s.label, s.data, single[i]))) },
      options: b.chart === 'bar' && b.labels.length > 6 && b.labels.some((l) => String(l).length > 12) ? { indexAxis: 'y', scales: { x: { ticks: { precision: 0 } }, y: { grid: { display: false } } } } : {},
    }));
    const tableData = { columns: [{ key: 'rotulo', label: 'Item' }, ...b.series.map((s, i) => ({ key: `s${i}`, label: s.label, align: 'right' }))], rows: b.labels.map((l, i) => Object.fromEntries([['rotulo', l], ...b.series.map((s, j) => [`s${j}`, s.data[i]])])) };
    const tbl = h('div', { hidden: true }, table(tableData.columns, tableData.rows, { compact: true, maxRows: 40 }));
    const box = h('div', { class: 'grafico-box' }, canvas);
    const toggle = h('button', { class: 'btn-link', onclick: () => { tbl.hidden = !tbl.hidden; box.hidden = !tbl.hidden; toggle.textContent = tbl.hidden ? 'Ver tabela' : 'Ver gráfico'; } }, 'Ver tabela');
    return h('div', { class: 'card' }, h('div', { class: 'card-topo' }, h('h3', {}, b.title), toggle), box, tbl);
  }
  return null;
}

export async function render(root) {
  let convId = null;
  let busy = false;
  const lista = h('div', { class: 'lista' });
  const msgs = h('div', { class: 'chat-msgs', 'aria-live': 'polite' });
  const input = h('textarea', { rows: 1, placeholder: 'Pergunte sobre a frequência… (Enter envia, Shift+Enter quebra linha)', 'aria-label': 'Pergunta' });
  const send = h('button', { class: 'btn btn-primario', 'aria-label': 'Enviar' }, icon('enviar'), 'Enviar');
  const st = state.me.ia;
  const provider = h('span', {}, icon(st.provedor === 'openai' ? 'assistente' : 'info'),
    st.provedor === 'openai' ? ` Modelo: ${st.modelo}${st.pseudonimizacao ? ' · nomes de alunos pseudonimizados (LGPD)' : ''}` : ' Motor local: os dados não saem do servidor');

  root.append(h('div', { class: 'chat-layout' },
    h('aside', { class: 'chat-historico card' },
      h('button', { class: 'btn btn-primario btn-bloco', onclick: () => newConversation() }, icon('mais'), 'Nova conversa'),
      h('strong', { style: { fontSize: '.85rem', color: 'var(--texto-2)' } }, 'Conversas anteriores'), lista),
    h('section', { class: 'chat' },
      h('div', { class: 'chat-topo' }, provider, h('span', { style: { marginLeft: 'auto' } }, 'Somente leitura · respostas baseadas nos registros do sistema')),
      msgs, h('div', { class: 'chat-entrada' }, input, send))));

  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(); } });
  input.addEventListener('input', () => { input.style.height = 'auto'; input.style.height = `${Math.min(160, input.scrollHeight)}px`; });
  send.addEventListener('click', () => ask());

  function welcome() {
    msgs.replaceChildren(h('div', { class: 'chat-boasvindas' }, icon('assistente'),
      h('h2', {}, 'Assistente de Frequência'),
      h('p', { class: 'muted' }, 'Pergunte em linguagem natural. Eu consulto os registros reais de chamadas, faltas, turmas e calendário e respondo com números, tabelas, gráficos e interpretação. Se você não indicar o período, considero o ano atual.'),
      h('div', { class: 'sugestoes' }, SUGESTOES.map((s) => h('button', { class: 'sugestao', onclick: () => ask(s) }, s)))));
  }

  function addUser(text) { msgs.append(h('div', { class: 'msg msg-user' }, text)); }
  function addAssistant(m) {
    const content = h('div', { html: markdown(m.content) });
    const blocks = (m.blocks || []).map(renderBlock).filter(Boolean);
    const meta = m.meta || {};
    const foot = h('div', { class: 'msg-rodape' },
      meta.aviso ? h('span', { class: 'selo selo-alerta' }, meta.aviso) : null,
      meta.ferramentas && meta.ferramentas.length ? h('span', { title: 'Consultas realizadas ao banco de dados' }, `Consultas: ${[...new Set(meta.ferramentas)].join(', ')}`) : null,
      m.id ? h('button', { class: 'btn btn-sec btn-peq', onclick: (e) => exp(m.id, 'pdf', e.currentTarget) }, icon('pdf'), 'PDF') : null,
      m.id ? h('button', { class: 'btn btn-sec btn-peq', onclick: (e) => exp(m.id, 'xlsx', e.currentTarget) }, icon('excel'), 'Excel') : null);
    msgs.append(h('div', { class: 'msg msg-ia' }, content, blocks.length ? h('div', { class: 'msg-blocos' }, blocks) : null, foot));
  }
  async function exp(id, formato, btn) {
    btn.disabled = true;
    try { await download(`/api/ia/exportar/${id}?formato=${formato}`, `assistente.${formato}`); } catch (e) { toast(e.message, 'erro'); } finally { btn.disabled = false; }
  }
  const scroll = () => { msgs.scrollTop = msgs.scrollHeight; };

  async function ask(text) {
    const q = (text || input.value).trim();
    if (!q || busy) return;
    busy = true; send.disabled = true; input.value = ''; input.style.height = 'auto';
    if (!convId) msgs.replaceChildren();
    addUser(q);
    const typing = h('div', { class: 'msg msg-ia digitando', 'aria-label': 'Analisando' }, h('span'), h('span'), h('span'), h('small', { class: 'muted', style: { marginLeft: '8px' } }, 'Consultando os dados…'));
    msgs.append(typing); scroll();
    try {
      const f = state.filtro ? resolvePeriod(state.filtro) : null;
      const r = await api.post('/api/ia/perguntar', { conversa_id: convId, pergunta: q, filtros: f ? { from: f.from, to: f.to } : null });
      typing.remove();
      const isNew = !convId;
      convId = r.conversa_id;
      addAssistant(r.mensagem);
      if (isNew) await loadList();
    } catch (e) {
      typing.remove();
      msgs.append(h('div', { class: 'msg msg-ia' }, h('div', { class: 'aviso aviso-erro' }, icon('alerta'), e.message)));
    } finally { busy = false; send.disabled = false; input.focus(); scroll(); }
  }

  async function open(id) {
    try {
      const c = await api.get(`/api/ia/conversas/${id}`);
      convId = c.id;
      msgs.replaceChildren();
      for (const m of c.mensagens) (m.role === 'user' ? addUser(m.content) : addAssistant(m));
      scroll();
      loadList();
    } catch (e) { toast(e.message, 'erro'); }
  }

  function newConversation() { convId = null; welcome(); loadList(); input.focus(); }

  async function loadList() {
    const conv = await api.get('/api/ia/conversas');
    lista.replaceChildren(...(conv.length ? conv.map((c) => h('div', { class: `conversa-item ${c.id === convId ? 'ativa' : ''}`, onclick: () => open(c.id), title: c.title },
      h('span', {}, c.title),
      h('button', { class: 'btn-icone', 'aria-label': 'Excluir conversa', title: 'Excluir conversa', onclick: async (e) => {
        e.stopPropagation();
        if (!(await confirmar({ title: 'Excluir conversa', message: `Excluir a conversa “${c.title}”?`, confirmText: 'Excluir', danger: true }))) return;
        await api.del(`/api/ia/conversas/${c.id}`);
        if (c.id === convId) newConversation(); else loadList();
      } }, icon('lixo')))) : [h('p', { class: 'muted', style: { fontSize: '.85rem' } }, 'Nenhuma conversa ainda.')]));
  }

  welcome();
  await loadList();
  input.focus();
}

'use strict';
/**
 * Assistente IA — orquestração.
 *  - Com OPENAI_API_KEY: usa a API de chat (function calling). O modelo só acessa dados por meio das
 *    ferramentas validadas de tools.js (somente leitura). A chave fica apenas no servidor.
 *  - Sem chave (ou se a API falhar): usa o motor local (local.js), que consulta as mesmas ferramentas.
 *  - LGPD: por padrão os nomes de alunos são pseudonimizados (Aluno#ID) antes de sair do servidor;
 *    matrícula e outros dados pessoais nunca são enviados. Os nomes reais são restaurados na resposta.
 */
const { all, get, run, audit } = require('../db');
const D = require('../dates');
const { toolDefinitions, runTool } = require('./tools');
const local = require('./local');
const { presets } = require('./periods');

const cfg = () => ({
  apiKey: process.env.OPENAI_API_KEY || '',
  model: process.env.OPENAI_MODEL || 'gpt-4.1-mini',
  baseUrl: (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, ''),
  pseudo: process.env.IA_PSEUDONIMIZAR !== '0',
  maxSteps: 8,
});

function status() {
  const c = cfg();
  return { provedor: c.apiKey ? 'openai' : 'local', modelo: c.apiKey ? c.model : 'motor local (sem envio de dados)', pseudonimizacao: c.pseudo };
}

/* ------------------------------ pseudonimização ------------------------------ */

function nameIndex(db) {
  return all(db, 'SELECT id, name FROM students').sort((a, b) => b.name.length - a.name.length);
}
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function pseudonymize(text, idx) {
  let out = String(text || '');
  for (const s of idx) {
    if (s.name.length < 3) continue;
    out = out.replace(new RegExp(esc(s.name), 'gi'), `Aluno#${s.id}`);
  }
  return out;
}
function restore(text, db) {
  return String(text || '').replace(/Aluno#(\d+)/g, (m, id) => {
    const s = get(db, 'SELECT name FROM students WHERE id = ?', Number(id));
    return s ? s.name : m;
  });
}

/* ------------------------------ prompt de sistema ------------------------------ */

function systemPrompt(db, ui, pseudo) {
  const today = D.today();
  const p = presets(today);
  const sy = get(db, 'SELECT * FROM school_years WHERE year = ?', Number(today.slice(0, 4)));
  const periods = Object.values(p).map((x) => `- ${x.rotulo}: ${x.from} a ${x.to}`).join('\n');
  return [
    'Você é o Assistente de Frequência Escolar, um analista de dados especializado em gestão escolar. Responda SEMPRE em português brasileiro.',
    `Data atual: ${today} (${D.DIAS_SEMANA[D.weekday(today)]}). Ano letivo corrente: ${today.slice(0, 4)}${sy ? ` (início ${sy.start_date || 'não definido'}, fim ${sy.end_date || 'não definido'})` : ''}.`,
    `Períodos de referência já calculados:\n${periods}`,
    ui && ui.from && ui.to ? `Filtro ativo na tela do usuário: ${ui.from} a ${ui.to}${ui.turma ? `, turma ${ui.turma}` : ''}. Use-o apenas se o usuário se referir ao "período selecionado".` : '',
    'REGRAS:',
    '1. Todo número deve vir das ferramentas. Nunca invente, estime ou complete dados. Se uma ferramenta indicar sem_dados, diga claramente que não há dados suficientes.',
    '2. Sempre informe o período analisado (datas) na resposta. Se o usuário não disser o período, use o ano atual e avise isso.',
    '3. "Faltas" = faltas não justificadas. Faltas justificadas são informadas separadamente. Frequência = (presenças + justificadas) ÷ registros.',
    '4. Dias sem chamada, fins de semana, feriados, férias e recessos não entram nos cálculos (as ferramentas já tratam isso).',
    '5. Para falar de um aluno pelo nome, use buscar_aluno para obter o aluno_id. Para turmas, use listar_turmas para obter turma_id (ex.: "8º ano" pode ser várias turmas).',
    '6. Você tem acesso SOMENTE LEITURA. Não é possível alterar, excluir ou criar registros; se pedirem, explique que isso deve ser feito nas abas do sistema.',
    pseudo ? '7. Por privacidade (LGPD), alunos aparecem como "Aluno#ID". Use exatamente esse identificador no texto (ele será convertido no nome real para o usuário). Não tente adivinhar nomes.' : '',
    '8. Mantenha o contexto da conversa: "nela", "essa turma", "ele" referem-se ao último item citado.',
    '9. Formate em Markdown: títulos curtos em negrito, listas e tabelas quando útil. Depois dos números, apresente uma interpretação curta (o que merece atenção, comparações, sugestões). Tabelas e gráficos das ferramentas consultadas são exibidos automaticamente abaixo da sua resposta — não precisa repetir todos os dados.',
    '10. Mínimo legal de frequência (LDB): 75%. Abaixo de 85% é zona de atenção.',
  ].filter(Boolean).join('\n');
}

/* ------------------------------ OpenAI ------------------------------ */

async function callOpenAI(c, messages, tools) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 60000);
  try {
    const res = await fetch(`${c.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${c.apiKey}` },
      body: JSON.stringify({ model: c.model, messages, tools, tool_choice: 'auto', temperature: 0.2 }),
      signal: ctrl.signal,
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`API de IA respondeu ${res.status}: ${(body.error && body.error.message) || 'erro desconhecido'}`);
    return body.choices[0].message;
  } finally { clearTimeout(timer); }
}

async function answerOpenAI(db, question, history, ui) {
  const c = cfg();
  const idx = c.pseudo ? nameIndex(db) : [];
  const p = (t) => (c.pseudo ? pseudonymize(t, idx) : t);
  const messages = [{ role: 'system', content: systemPrompt(db, ui, c.pseudo) }];
  for (const m of history.slice(-12)) messages.push({ role: m.role, content: p(m.content).slice(0, 4000) });
  messages.push({ role: 'user', content: p(question) });
  const tools = toolDefinitions();
  const blocks = []; const used = [];
  for (let step = 0; step < c.maxSteps; step++) {
    const msg = await callOpenAI(c, messages, tools);
    messages.push(msg);
    if (!msg.tool_calls || !msg.tool_calls.length) {
      return { text: restore(msg.content || '', db), blocks, tools: used };
    }
    for (const tc of msg.tool_calls) {
      let args = {};
      try { args = JSON.parse(tc.function.arguments || '{}'); } catch { args = {}; }
      const r = runTool(db, tc.function.name, args, { pseudo: c.pseudo });
      used.push({ name: tc.function.name, args, ok: r.ok });
      if (r.ok) blocks.push(...(r.blocks || []));
      messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(r.data).slice(0, 20000) });
    }
  }
  return { text: 'Não consegui concluir a análise dentro do limite de consultas. Tente reformular a pergunta de forma mais específica.', blocks, tools: used };
}

/* ------------------------------ conversas ------------------------------ */

function listConversations(db, userId) {
  return all(db, `SELECT c.id, c.title, c.updated_at, (SELECT COUNT(*) FROM ai_messages m WHERE m.conversation_id = c.id) AS mensagens
    FROM ai_conversations c WHERE c.user_id = ? ORDER BY c.updated_at DESC, c.id DESC LIMIT 100`, userId);
}

function getConversation(db, userId, id) {
  const c = get(db, 'SELECT * FROM ai_conversations WHERE id = ? AND user_id = ?', Number(id), userId);
  if (!c) return null;
  const msgs = all(db, 'SELECT id, role, content, blocks, meta, created_at FROM ai_messages WHERE conversation_id = ? ORDER BY id', c.id)
    .map((m) => ({ ...m, blocks: JSON.parse(m.blocks), meta: JSON.parse(m.meta) }));
  return { ...c, context: JSON.parse(c.context || '{}'), mensagens: msgs };
}

function deleteConversation(db, userId, id) {
  run(db, 'DELETE FROM ai_conversations WHERE id = ? AND user_id = ?', Number(id), userId);
}

/** Dedupe de blocos idênticos (mesma ferramenta chamada duas vezes). */
function uniqueBlocks(blocks) {
  const seen = new Set();
  return blocks.filter((b) => { const k = JSON.stringify(b); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 12);
}

async function ask(db, user, { conversationId, question, ui }) {
  const q = String(question || '').trim().slice(0, 2000);
  if (!q) throw Object.assign(new Error('Digite uma pergunta.'), { status: 400 });
  let conv = conversationId ? getConversation(db, user.id, conversationId) : null;
  if (!conv) {
    const r = run(db, 'INSERT INTO ai_conversations(user_id, title) VALUES (?, ?)', user.id, q.slice(0, 70));
    conv = getConversation(db, user.id, r.lastInsertRowid);
  }
  const history = conv.mensagens.map((m) => ({ role: m.role, content: m.content }));
  const c = cfg();
  let result; let provider = 'local'; let aviso = null;
  if (c.apiKey) {
    try {
      result = await answerOpenAI(db, q, history, ui);
      provider = 'openai';
    } catch (e) {
      aviso = `O provedor de IA não respondeu (${e.message}). Resposta gerada pelo motor local.`;
    }
  }
  if (!result) result = local.answer(db, q, conv.context, { ui });
  const newCtx = result.context || conv.context;
  const blocks = uniqueBlocks(result.blocks || []);
  const meta = { provedor: provider, ferramentas: (result.tools || []).map((t) => t.name), aviso };
  run(db, 'INSERT INTO ai_messages(conversation_id, role, content) VALUES (?, ?, ?)', conv.id, 'user', q);
  const ins = run(db, 'INSERT INTO ai_messages(conversation_id, role, content, blocks, meta) VALUES (?,?,?,?,?)',
    conv.id, 'assistant', result.text, JSON.stringify(blocks), JSON.stringify(meta));
  run(db, "UPDATE ai_conversations SET context = ?, updated_at = datetime('now') WHERE id = ?", JSON.stringify(newCtx), conv.id);
  audit(db, user, 'consulta_ia', 'assistente', conv.id, { pergunta: q.slice(0, 300), provedor: provider, ferramentas: meta.ferramentas });
  return {
    conversa_id: conv.id,
    mensagem: { id: Number(ins.lastInsertRowid), role: 'assistant', content: result.text, blocks, meta, created_at: new Date().toISOString() },
  };
}

/** Converte uma resposta da IA em documento exportável (PDF/Excel). */
function messageToDocument(db, userId, messageId) {
  const m = get(db, `SELECT m.*, c.user_id FROM ai_messages m JOIN ai_conversations c ON c.id = m.conversation_id WHERE m.id = ? AND m.role = 'assistant'`, Number(messageId));
  if (!m || m.user_id !== userId) return null;
  const q = get(db, "SELECT content FROM ai_messages WHERE conversation_id = ? AND id < ? AND role = 'user' ORDER BY id DESC LIMIT 1", m.conversation_id, m.id);
  const blocks = JSON.parse(m.blocks);
  const plainText = m.content.replace(/\*\*|__|_(?=\S)|(?<=\S)_|`/g, '').replace(/^#+\s*/gm, '');
  const sections = [{ type: 'text', title: 'Resposta do assistente', text: plainText }];
  for (const b of blocks) {
    if (b.type === 'table') sections.push({ type: 'table', title: b.title, columns: b.columns, rows: b.rows });
    else if (b.type === 'kpis') sections.push({ type: 'kv', title: b.title, items: b.items.map((i) => [i.label, i.value]) });
    else if (b.type === 'chart') {
      const cols = [{ key: 'rotulo', label: 'Item', width: 3 }, ...b.series.map((s, i) => ({ key: `s${i}`, label: s.label, align: 'right' }))];
      const rows = b.labels.map((l, i) => Object.fromEntries([['rotulo', l], ...b.series.map((s, j) => [`s${j}`, s.data[i]])]));
      sections.push({ type: 'table', title: `${b.title} (dados do gráfico)`, columns: cols, rows });
    }
  }
  return { title: 'Relatório do Assistente IA', subtitle: q ? `Pergunta: ${q.content}` : '', sections };
}

module.exports = { ask, status, listConversations, getConversation, deleteConversation, messageToDocument, pseudonymize, restore, systemPrompt };

/* Administração: usuários, backup/restauração, histórico de alterações, configurações e privacidade. */
import { api } from '../api.js';
import { state, can } from '../app.js';
import { h, icon, toast, confirmar, formModal, table, download, modal } from '../ui.js';

const ACOES = { criar: 'Criou', editar: 'Editou', excluir: 'Excluiu', transferir: 'Transferiu', criar_lote: 'Cadastrou em lote', login: 'Entrou', login_falhou: 'Login falhou', definir: 'Definiu', restaurar: 'Restaurou', exportar: 'Exportou', consulta_ia: 'Consultou a IA', configurar: 'Configurou', alterar_senha: 'Alterou senha' };

export async function render(root) {
  const tabs = [];
  if (can('usuarios')) tabs.push(['usuarios', 'Usuários e permissões']);
  if (can('backup')) tabs.push(['backup', 'Backup e restauração']);
  if (can('auditoria')) tabs.push(['auditoria', 'Histórico de alterações']);
  tabs.push(['privacidade', 'Privacidade (LGPD)']);
  let tab = tabs[0][0];
  const bar = h('div', { class: 'abas' });
  const body = h('div');
  root.append(bar, body);
  const drawTabs = () => bar.replaceChildren(...tabs.map(([k, l]) => h('button', { class: `aba ${tab === k ? 'ativa' : ''}`, onclick: () => { tab = k; drawTabs(); show(); } }, l)));
  async function show() {
    body.replaceChildren(h('div', { class: 'carregando' }, 'Carregando…'));
    try {
      if (tab === 'usuarios') await users();
      else if (tab === 'backup') await backups();
      else if (tab === 'auditoria') await audit(1);
      else privacy();
    } catch (e) { body.replaceChildren(h('div', { class: 'aviso aviso-erro' }, icon('alerta'), e.message)); }
  }

  async function users() {
    const { usuarios, perfis } = await api.get('/api/usuarios');
    const escola = h('input', { value: state.me.escola || '', placeholder: 'Nome da escola', 'aria-label': 'Nome da escola' });
    body.replaceChildren(
      h('section', { class: 'card secao' }, h('div', { class: 'card-topo' }, h('h3', {}, 'Identificação da escola')),
        h('div', { class: 'periodo' }, escola, h('button', { class: 'btn btn-primario', onclick: async () => { await api.put('/api/config', { escola: escola.value }); state.me.escola = escola.value; toast('Nome da escola salvo. Ele aparece nos relatórios.'); } }, 'Salvar'))),
      h('section', { class: 'card' },
        h('div', { class: 'card-topo' }, h('h3', {}, 'Usuários'), h('button', { class: 'btn btn-primario', onclick: () => userForm(null, perfis) }, icon('mais'), 'Novo usuário')),
        table([
          { key: 'name', label: 'Nome' }, { key: 'username', label: 'Usuário' },
          { key: 'role', label: 'Perfil', format: (v) => perfis[v] },
          { key: 'active', label: 'Situação', format: (v) => h('span', { class: `selo ${v ? 'selo-ativo' : 'selo-inativo'}` }, v ? 'Ativo' : 'Bloqueado') },
          { key: 'id', label: '', sortable: false, format: (v, u) => h('div', { class: 'acoes-linha' }, h('button', { class: 'btn-icone', title: 'Editar', 'aria-label': `Editar ${u.name}`, onclick: () => userForm(u, perfis) }, icon('editar'))) },
        ], usuarios),
        h('div', { class: 'muted', style: { fontSize: '.84rem', marginTop: '10px' } },
          h('p', {}, h('strong', {}, 'Administrador: '), 'acesso total, inclusive usuários, backup, exclusão de chamadas e histórico de alterações.'),
          h('p', {}, h('strong', {}, 'Secretaria: '), 'faz chamadas, cadastra turmas/alunos, edita o calendário, consulta relatórios e usa o Assistente IA.'),
          h('p', {}, h('strong', {}, 'Consulta: '), 'apenas visualiza painéis e relatórios e usa o Assistente IA (somente leitura).'))));
  }

  function userForm(u, perfis) {
    const fields = [{ name: 'name', label: 'Nome', required: true, value: u ? u.name : '' }];
    if (!u) fields.push({ name: 'username', label: 'Usuário (login)', required: true });
    fields.push({ name: 'role', label: 'Perfil de acesso', type: 'select', value: u ? u.role : 'secretaria', options: Object.entries(perfis).map(([value, label]) => ({ value, label })) });
    if (u) fields.push({ name: 'active', label: 'Situação', type: 'select', value: u.active ? '1' : '0', options: [{ value: '1', label: 'Ativo' }, { value: '0', label: 'Bloqueado' }] });
    fields.push({ name: 'password', label: u ? 'Nova senha (deixe em branco para manter)' : 'Senha', type: 'password', required: !u, autocomplete: 'new-password', hint: 'Mínimo de 8 caracteres, com letras e números.' });
    formModal({
      title: u ? `Editar ${u.name}` : 'Novo usuário', fields,
      onSubmit: async (d) => {
        if (u) await api.put(`/api/usuarios/${u.id}`, { ...d, active: d.active === '1', password: d.password || undefined });
        else await api.post('/api/usuarios', d);
        toast('Usuário salvo.');
        await users();
      },
    });
  }

  async function backups() {
    const copias = await api.get('/api/backup/copias');
    const file = h('input', { type: 'file', accept: '.json,application/json', 'aria-label': 'Arquivo de backup' });
    body.replaceChildren(
      h('div', { class: 'aviso aviso-info' }, icon('info'), h('div', {}, 'Os dados ficam salvos no banco de dados do servidor (arquivo ', h('code', {}, 'data/escola.db'), '). O sistema faz uma cópia automática ao iniciar e a cada 24 horas, mantendo as 30 mais recentes. Recomenda-se baixar um backup completo periodicamente e guardá-lo em outro local (pendrive, nuvem).')),
      h('div', { class: 'grade grade-2 secao' },
        h('section', { class: 'card' }, h('div', { class: 'card-topo' }, h('h3', {}, 'Baixar backup completo')),
          h('p', { class: 'muted' }, 'Arquivo .json com turmas, alunos, chamadas, calendário, usuários, histórico de alterações e conversas do assistente.'),
          h('button', { class: 'btn btn-primario', onclick: async (e) => { const btn = e.currentTarget; btn.disabled = true; try { await download('/api/backup', 'backup.json'); toast('Backup baixado.'); } catch (err) { toast(err.message, 'erro'); } finally { btn.disabled = false; } } }, icon('download'), 'Baixar backup agora')),
        h('section', { class: 'card' }, h('div', { class: 'card-topo' }, h('h3', {}, 'Restaurar backup')),
          h('p', { class: 'muted' }, 'Substitui TODOS os dados atuais pelos do arquivo. Antes de restaurar, o sistema salva automaticamente uma cópia de segurança do estado atual.'),
          h('div', { class: 'periodo' }, file, h('button', { class: 'btn btn-perigo', onclick: () => restore(file) }, icon('upload'), 'Restaurar')))),
      h('section', { class: 'card' }, h('div', { class: 'card-topo' }, h('h3', {}, 'Cópias automáticas do banco de dados'),
        h('button', { class: 'btn btn-sec btn-peq', onclick: async () => { await api.post('/api/backup/copias'); toast('Cópia criada.'); backups(); } }, icon('mais'), 'Criar cópia agora')),
        table([
          { key: 'arquivo', label: 'Arquivo' },
          { key: 'tamanho', label: 'Tamanho', align: 'right', format: (v) => `${(v / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} KB` },
          { key: 'arquivo', label: '', sortable: false, format: (v) => h('button', { class: 'btn-link', onclick: () => download(`/api/backup/copias/${encodeURIComponent(v)}`, v).catch((e) => toast(e.message, 'erro')) }, 'Baixar') },
        ], copias, { empty: 'Nenhuma cópia ainda.' }),
        h('p', { class: 'muted', style: { fontSize: '.84rem' } }, 'Para restaurar uma cópia .db: pare o sistema, substitua o arquivo data/escola.db pela cópia desejada e inicie novamente.')));
  }

  async function restore(file) {
    const f = file.files[0];
    if (!f) { toast('Selecione um arquivo de backup (.json).', 'erro'); return; }
    let data;
    try { data = JSON.parse(await f.text()); } catch { toast('O arquivo não é um JSON válido.', 'erro'); return; }
    const n = data && data.dados ? Object.entries(data.dados).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.length : 0}`).join('\n') : '';
    const ok = await confirmar({ title: 'Restaurar backup', message: `Todos os dados atuais serão substituídos pelo backup de ${data.geradoEm ? new Date(data.geradoEm).toLocaleString('pt-BR') : 'data desconhecida'}.\n\n${n}\n\nVocê precisará entrar novamente. Deseja continuar?`, confirmText: 'Restaurar', danger: true });
    if (!ok) return;
    try {
      const r = await api.post('/api/backup/restaurar', data);
      modal({ title: 'Backup restaurado', body: h('p', {}, `Dados restaurados com sucesso. Cópia de segurança do estado anterior: ${r.copiaDeSeguranca || '—'}. Entre novamente para continuar.`), actions: [{ label: 'Entrar novamente', class: 'btn-primario', onClick: () => location.reload() }] });
    } catch (e) { toast(e.message, 'erro', 7000); }
  }

  async function audit(page) {
    const entidade = h('select', { 'aria-label': 'Tipo de registro' }, [['', 'Todos'], ['chamada', 'Chamadas'], ['aluno', 'Alunos'], ['turma', 'Turmas'], ['calendario', 'Calendário'], ['usuario', 'Usuários'], ['backup', 'Backup'], ['assistente', 'Assistente IA'], ['relatorio', 'Relatórios']].map(([v, l]) => h('option', { value: v }, l)));
    const box = h('div');
    const load = async (p) => {
      const r = await api.get('/api/auditoria', { pagina: p, entidade: entidade.value });
      box.replaceChildren(table([
        { key: 'ts', label: 'Data/hora (UTC)', format: (v) => v.replace('T', ' ') },
        { key: 'username', label: 'Usuário', format: (v) => v || '—' },
        { key: 'action', label: 'Ação', format: (v) => ACOES[v] || v },
        { key: 'entity', label: 'Registro' }, { key: 'entity_id', label: 'ID' },
        { key: 'details', label: 'Detalhes', sortable: false, format: (v) => (v ? h('pre', { class: 'detalhes' }, JSON.stringify(v, null, 1).slice(0, 600)) : '') },
      ], r.registros, { compact: true }),
      h('div', { class: 'paginacao' },
        h('button', { class: 'btn btn-sec btn-peq', disabled: r.pagina <= 1, onclick: () => load(r.pagina - 1) }, 'Anterior'),
        h('span', { class: 'muted' }, `Página ${r.pagina} de ${r.paginas} · ${r.total} registro(s)`),
        h('button', { class: 'btn btn-sec btn-peq', disabled: r.pagina >= r.paginas, onclick: () => load(r.pagina + 1) }, 'Próxima')));
    };
    entidade.addEventListener('change', () => load(1));
    body.replaceChildren(h('div', { class: 'filtros' }, h('strong', {}, 'Histórico de alterações'), entidade, h('span', { class: 'muted' }, 'Toda criação, edição, exclusão, login e consulta ao assistente é registrada.')), h('section', { class: 'card' }, box));
    await load(page);
  }

  function privacy() {
    const st = state.me.ia;
    body.replaceChildren(h('section', { class: 'card' }, h('div', { class: 'card-topo' }, h('h3', {}, 'Proteção de dados pessoais (LGPD)')),
      h('ul', {},
        h('li', {}, 'Acesso somente com usuário e senha (senhas armazenadas com hash scrypt; sessão em cookie HttpOnly e SameSite=Strict, expira em 12 horas).'),
        h('li', {}, 'Perfis de permissão: Administrador, Secretaria e Consulta.'),
        h('li', {}, 'Histórico de alterações registra quem fez cada operação, incluindo consultas ao Assistente IA e exportações.'),
        h('li', {}, 'Dados ficam no banco local do servidor da escola. Backups automáticos diários.'),
        h('li', {}, `Assistente IA: ${st.provedor === 'openai' ? `usa a API da OpenAI (${st.modelo}) somente pelo servidor — a chave nunca vai ao navegador. ${st.pseudonimizacao ? 'Os nomes dos alunos são substituídos por códigos (Aluno#ID) antes do envio; matrículas e outros dados pessoais nunca são enviados.' : 'ATENÇÃO: a pseudonimização está desativada (IA_PSEUDONIMIZAR=0).'}` : 'motor local — nenhum dado é enviado a serviços externos.'}`),
        h('li', {}, 'O assistente tem acesso somente leitura, por meio de consultas validadas; ele não consegue alterar ou excluir registros.'),
        h('li', {}, 'Recomendação: use HTTPS quando o sistema for acessado pela rede (defina COOKIE_SEGURO=1).'))));
  }

  drawTabs();
  await show();
}

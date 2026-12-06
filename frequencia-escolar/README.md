# Frequência Escolar — Sistema de Controle de Frequência

Sistema web completo para a rotina de chamadas de uma escola: realizar a chamada diária, registrar
faltas (justificadas ou não), acompanhar a frequência e analisar dados por dia, semana, mês e ano,
com um **Assistente IA** que responde perguntas em português usando os registros reais do banco.

Tudo em português brasileiro, responsivo (computador, tablet e celular), com login, permissões,
histórico de alterações e backup.

---

## 1. Como executar

Requisitos: **Node.js 22.13 ou superior** (usa o SQLite embutido no Node; nada para compilar).

```bash
cd frequencia-escolar
npm install
cp .env.example .env      # opcional: porta, fuso, chave da OpenAI
npm start
```

Abra `http://localhost:3000`. No **primeiro acesso** o sistema pede para criar a conta de
administrador (e o nome da escola). Depois disso, o administrador cadastra os demais usuários.

Para acessar pelo celular/tablet na mesma rede Wi-Fi, use o IP do computador: `http://192.168.0.10:3000`.

### Conhecer o sistema com dados de demonstração (opcional)

```bash
npm run seed:demo     # cria data/demo.db (7 turmas, ~170 alunos, ano letivo 2026 completo)
npm run start:demo    # login: admin / demo1234
```

O banco de demonstração é um arquivo **separado** (`data/demo.db`). O banco real (`data/escola.db`)
começa vazio e nunca recebe dados fictícios.

### Testes

```bash
npm test              # regras de negócio, cálculos, exportação, backup, IA (local e OpenAI simulada), API e permissões
npm run test:e2e      # navegador real (Playwright): fluxo completo do primeiro acesso ao backup
```

---

## 2. Arquitetura

```
frequencia-escolar/
├── server/                 Node.js + Express (API REST) + SQLite (node:sqlite)
│   ├── index.js            inicialização, .env, backups automáticos
│   ├── app.js              rotas da API, segurança (CSP, CSRF), arquivos estáticos
│   ├── db.js               esquema do banco, transações, histórico de alterações
│   ├── auth.js             senhas (scrypt), sessões, perfis e permissões
│   ├── services.js         regras: turmas, alunos, chamadas, calendário
│   ├── stats.js            ★ motor único de cálculos (painel, ranking, estatísticas, relatórios, IA)
│   ├── reports.js          montagem dos relatórios
│   ├── export.js           PDF (pdfkit) e Excel (exceljs)
│   ├── backup.js           backup JSON, restauração, cópias automáticas do banco
│   └── ai/
│       ├── tools.js        camada intermediária IA ↔ banco (ferramentas validadas, somente leitura)
│       ├── index.js        orquestração: OpenAI (function calling) ou motor local; pseudonimização
│       ├── local.js        motor de linguagem natural local (funciona sem chave/offline)
│       └── periods.js      períodos de referência (hoje, esta semana, mês passado…)
├── public/                 interface (HTML + CSS + JavaScript em módulos, sem build)
│   ├── js/app.js           login, menu lateral, rotas, filtro de período compartilhado
│   ├── js/ui.js            componentes: tabelas, modais, gráficos (Chart.js), markdown
│   └── js/views/           painel, chamada, turmas, ranking, estatísticas, calendário, relatórios, assistente, administração
├── tests/                  testes automatizados
└── data/                   banco de dados e backups (criado automaticamente; fora do Git)
```

Módulos: **Cadastro** (turmas/alunos) → **Chamada** (registros) → **Calendário** (dias letivos) →
**Estatísticas** (`stats.js`, usado por painel, ranking, médias, relatórios e IA). Como todas as telas
e o assistente usam o mesmo motor de cálculo, os números são sempre consistentes entre si.

## 3. Banco de dados

| Tabela | Conteúdo |
|---|---|
| `classes` | turmas: nome/número, série, turno, ano letivo, arquivada. Único por (nome, ano). |
| `students` | alunos: nome completo, matrícula (opcional, única), turma, situação (ativo/inativo/transferido). |
| `student_transfers` | histórico de transferências entre turmas. |
| `attendance_sessions` | uma chamada = turma + data. **Único por (turma, data)** → impede chamada duplicada. |
| `attendance_records` | um registro por aluno na chamada: `P` presente, `A` falta, `J` falta justificada. |
| `calendar_events` | feriados, férias, recessos, dias sem aula e eventos (intervalos de datas). |
| `school_years` | início e encerramento de cada ano letivo. |
| `users`, `sessions` | usuários (senha com hash scrypt), perfis e sessões de login. |
| `audit_log` | histórico de alterações: quem, quando, o quê (inclui consultas à IA e exportações). |
| `ai_conversations`, `ai_messages` | conversas do assistente (memória e histórico). |

A chamada guarda a turma **do dia**: quando um aluno é transferido, as faltas antigas continuam na turma antiga.

## 4. Regras de cálculo

- **Falta** só existe quando há chamada registrada e o aluno está marcado como ausente (`A`).
- **Faltas justificadas** (`J`) ficam em contador separado e **não** entram em "faltas" nas estatísticas principais.
- **Frequência (%)** = (presenças + justificadas) ÷ registros de chamada × 100.
- **Índice de faltas (%)** = faltas não justificadas ÷ registros × 100.
- **Dias sem aula** (feriado, férias, recesso, sem aula) não aceitam chamada; se uma data for marcada depois,
  as chamadas daquele dia saem dos cálculos (o sistema avisa quantas foram afetadas).
- **Médias** consideram **somente períodos com chamada registrada** (fins de semana, feriados e dias sem chamada não distorcem):
  - *Escola*: faltas ÷ nº de dias (semanas, meses, anos) com chamada.
  - *Por turma*: faltas ÷ nº de pares (turma × dia/semana/mês/ano) com chamada.
  - *Por aluno*: faltas ÷ nº de pares (aluno × dia/semana/mês/ano) com registro.
- **Rankings**: ordem decrescente de faltas não justificadas; empate → menor frequência → mais justificadas → nome.
- **Semana** = segunda a domingo. Alunos inativos/transferidos não aparecem em novas chamadas; o histórico é preservado.
- **Alertas** do assistente: frequência abaixo de 75% (mínimo da LDB), zona de atenção abaixo de 85%,
  3 ou mais faltas seguidas, ou metade ou mais das faltas no mesmo dia da semana (mínimo de 8 chamadas para evitar falso alarme).

## 5. Funcionalidades por aba

- **Painel**: alunos, turmas, presentes/ausentes, frequência e índice de faltas, turma e aluno com mais faltas,
  gráficos (evolução, presença × ausência, turmas, alunos); aviso de turmas sem chamada no dia. Filtro por dia/semana/mês/ano/período, turma e turno.
- **Realizar chamada**: turma + data, lista automática, P / F / FJ, "marcar todos como presentes" em um clique,
  rascunho guardado no navegador, resumo ao finalizar (matriculados, presentes, ausentes, justificados, %, lista nominal),
  bloqueio de duplicidade, edição com **salvamento automático**.
- **Turmas e alunos**: criar/editar/arquivar/excluir turmas, cadastro individual ou em lote (colar lista), editar,
  arquivar, transferir, ficha do aluno, tabela geral de turmas com alunos e totais.
- **Ranking de faltas**: alunos e turmas por dia, semana, mês, ano ou período; filtros por turma, aluno e turno.
- **Estatísticas e médias**: médias diária/semanal/mensal/anual por aluno, por turma e da escola; totais acumulados;
  frequência de cada aluno, turma e da escola; faltas por mês, semana e dia da semana.
- **Calendário escolar**: 12 meses, troca de ano, hoje destacado, dias com e sem chamada, feriados/férias/recessos,
  início e fim do ano letivo; clique num dia para ver chamadas, turmas e faltas. Botão "Preparar 2027" para o novo ano letivo.
- **Relatórios**: filtros por dia/semana/mês/ano/período, turma, aluno e turno; presentes, ausentes, faltas por aluno e turma,
  frequência, histórico de chamadas; exportação **PDF** e **Excel**.
- **Assistente IA**: chat com histórico, sugestões, memória de contexto, tabelas/gráficos e exportação PDF/Excel das respostas.
- **Administração**: usuários e perfis, backup/restauração, cópias automáticas, histórico de alterações, privacidade.

## 6. Assistente IA

O assistente nunca acessa o banco diretamente. Ele usa **ferramentas** (`server/ai/tools.js`), cada uma com
argumentos validados e **somente leitura**: `listar_turmas`, `buscar_aluno`, `resumo_frequencia`,
`ranking_alunos`, `ranking_turmas`, `serie_temporal`, `medias_faltas`, `comparar_periodos`, `comparar_turmas`,
`relatorio_aluno`, `padroes_faltas`, `chamadas_do_dia`, `calendario_escolar`.

- **Com `OPENAI_API_KEY`** no `.env`: usa a API da OpenAI com *function calling* (modelo configurável em `OPENAI_MODEL`;
  `OPENAI_BASE_URL` permite provedores compatíveis). A chave fica só no servidor.
- **Sem chave** (ou se a API falhar): o **motor local** interpreta a pergunta (período, turma, aluno, intenção),
  consulta as mesmas ferramentas e redige a resposta com interpretação. Nenhum dado sai do servidor.
- O assistente conhece a data atual, o ano letivo e o filtro de período selecionado nas telas; informa sempre o período
  analisado e diz quando não há dados, sem estimar números.
- Os gráficos e tabelas exibidos abaixo de cada resposta vêm diretamente das consultas, não do texto do modelo.

## 7. Segurança e LGPD

- Login obrigatório; senhas com scrypt; cookie de sessão HttpOnly + SameSite=Strict; bloqueio após tentativas repetidas.
- Perfis: **Administrador**, **Secretaria** (chamadas, cadastros, calendário) e **Consulta** (somente leitura).
- Proteção CSRF (API só aceita JSON), cabeçalhos de segurança (CSP, X-Frame-Options), consultas parametrizadas.
- Histórico de alterações de todas as operações relevantes, inclusive consultas ao assistente e exportações.
- IA: nomes de alunos são **pseudonimizados** (`Aluno#ID`) antes de ir ao provedor e restaurados na resposta;
  matrícula e outros dados pessoais nunca são enviados (`IA_PSEUDONIMIZAR=1`, padrão). Primeiros nomes digitados na pergunta
  só são enviados se não corresponderem ao nome completo de um aluno — prefira o motor local para máxima privacidade.
- Use HTTPS (proxy reverso) ao expor o sistema na rede e defina `COOKIE_SEGURO=1`.

## 8. Dados e backup

- Banco persistente em `data/escola.db`. Cada chamada e alteração é gravada na hora (transações).
- Cópia automática do banco ao iniciar e a cada 24 h em `data/backups/` (mantém as 30 mais recentes).
- **Administração → Backup**: baixar backup completo (.json), restaurar (com cópia de segurança automática do estado atual
  antes de substituir) e baixar cópias `.db`.
- Exclusões pedem confirmação; turmas e alunos com histórico não podem ser excluídos, apenas arquivados.

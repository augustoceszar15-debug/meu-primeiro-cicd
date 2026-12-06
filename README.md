# Minhas Notas — Sistema Inteligente de Cálculo de Notas

Cadastre suas disciplinas e notas, acompanhe sua média em tempo real e descubra
quanto precisa tirar na prova final. Feito em **HTML, CSS e JavaScript puro**:
sem build, sem dependências e sem servidor.

## Como executar

**Opção 1 — abrir direto:** dê dois cliques em `index.html`. Funciona em qualquer navegador moderno.

**Opção 2 — servidor local** (recomendado para abrir no celular pela mesma rede Wi-Fi):

```bash
python3 -m http.server 8000      # ou: npm start
```

Acesse `http://localhost:8000` (no celular, use o IP do computador, ex.: `http://192.168.0.10:8000`).

**Opção 3 — publicar:** como é um site estático, basta ativar o GitHub Pages
(Settings → Pages → branch `main`, pasta `/`), ou usar Netlify/Vercel.

## Como usar

| Ação | Como fazer |
|---|---|
| Adicionar disciplina | Digite o nome no campo do topo e toque em **Adicionar** (ou Enter). |
| Lançar notas | Digite a nota no campo de cada avaliação. Aceita vírgula ou ponto (`7,5` ou `7.5`). Enter vai para a próxima. |
| Adicionar avaliação | Botão **+ Adicionar avaliação** no card (ou Enter na última nota preenchida). |
| Remover avaliação | Botão **×** ao lado da nota. |
| Editar nome | Toque no nome ou no ícone de lápis. Enter salva, Esc cancela. |
| Excluir disciplina | Ícone de lixeira → confirmar. Dá para **Desfazer** pelo aviso que aparece. |
| Prova final | Quando a média fica abaixo de 7,0, aparece o campo **Prova final** com a nota mínima necessária. Lance a nota para ver o resultado final. |
| Filtrar | Toque em um card do painel (Aprovadas, Prova final, Reprovadas). Toque de novo para mostrar todas. |
| Backup | **Exportar backup** baixa um `.json`; **Importar backup** restaura (útil para trocar de aparelho). |

Os dados são salvos automaticamente no `localStorage` do navegador e continuam lá
ao atualizar a página ou fechar o navegador. Eles ficam **apenas naquele
navegador/dispositivo** — use o backup para levar para outro.

## Regras de cálculo

- **Média** = média aritmética das notas válidas da disciplina.
- **Média ≥ 7,0 → APROVADO!** (aprovação direta).
- **Média < 7,0 → PROVA FINAL!**
  - Nota necessária = `(6 × 2) − média` → ex.: média 5,5 ⇒ precisa de 6,5.
  - Média final = `(média + prova final) ÷ 2`; aprovado se **≥ 6,0**, senão **REPROVADO**.
  - Se a nota necessária passar de 10,0 (média abaixo de 2,0) → **REPROVADO**, com o aviso
    de que não é mais matematicamente possível ser aprovado.
- Disciplina sem nenhuma nota válida aparece como **SEM NOTAS** (não entra nas contagens de situação).

### Precisão e validações

- Notas de 0 a 10, com até 2 casas decimais. Valores fora da faixa, negativos ou texto
  mostram uma mensagem no próprio campo e **não entram no cálculo**.
- Campos vazios são ignorados (o card informa quantos estão vazios).
- Todos os cálculos usam **centésimos inteiros** (7,55 → 755), então não existem erros de
  ponto flutuante como `0,1 + 0,2 = 0,30000000000000004`.
- A média exibida é **truncada** em 2 casas (6,999… aparece como 6,99, nunca 7,00 com status de prova final).
- A nota necessária na final é **arredondada para cima** (média 5,333… ⇒ 6,67), garantindo
  que tirar exatamente o valor mostrado aprova.

## Estrutura

```
index.html          Estrutura da página e templates dos cards
css/style.css       Tema escuro, layout mobile-first, animações
js/calc.js          Regras de cálculo (puras, testáveis no Node)
js/app.js           Interface, eventos e persistência (localStorage)
tests/calc.test.js  Testes unitários das regras
tests/e2e.js        Teste ponta a ponta no navegador (Playwright)
```

## Testes

```bash
npm test            # testes unitários (Node 18+), sem dependências
npm run test:e2e    # teste no navegador; requer: npm i -D playwright && npx playwright install chromium
```

O teste E2E cobre aprovação, prova final (aprova com 6,5 e reprova com 6,49), reprovação
impossível, validações, edição de nome, remoção de avaliação, exclusão com desfazer, filtros,
persistência após recarregar/reabrir e ausência de rolagem horizontal em celular, tablet e desktop.

---

## Outro projeto neste repositório: Frequência Escolar

A pasta [`frequencia-escolar/`](frequencia-escolar/) contém um **Sistema de Controle de Frequência Escolar**
completo (chamadas, rankings, estatísticas, calendário, relatórios PDF/Excel e Assistente IA).
Veja as instruções em [`frequencia-escolar/README.md`](frequencia-escolar/README.md).

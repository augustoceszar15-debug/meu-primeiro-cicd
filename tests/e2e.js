/**
 * Teste ponta a ponta no navegador (Chromium via Playwright).
 * Uso: node tests/e2e.js   (requer o pacote "playwright" instalado)
 * Gera capturas de tela em tests/screenshots/.
 */
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const SHOTS = path.join(__dirname, 'screenshots');
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = decodeURIComponent(req.url.split('?')[0]);
      const file = path.join(ROOT, url === '/' ? 'index.html' : url);
      if (!file.startsWith(ROOT) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    });
    server.listen(0, () => resolve(server));
  });
}

async function addSubject(page, name) {
  await page.fill('#new-subject', name);
  await page.press('#new-subject', 'Enter');
  return page.locator('.card', { has: page.locator('.subject-name', { hasText: name }) });
}

async function setGrades(page, card, values) {
  for (let i = 0; i < values.length; i++) {
    if ((await card.locator('.grade-input').count()) <= i) {
      await card.locator('[data-action="add-grade"]').click();
    }
    await card.locator('.grade-input').nth(i).fill(String(values[i]));
  }
}

const text = (loc) => loc.innerText().then((t) => t.trim());

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const server = await serve();
  const url = `http://localhost:${server.address().port}/`;
  const browser = await chromium.launch();
  const errors = [];

  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    await page.goto(url);

    // Estado vazio
    assert.equal(await page.isVisible('#empty-state'), true);
    await page.screenshot({ path: path.join(SHOTS, '01-vazio-mobile.png') });

    // Validação de nome vazio / duplicado
    await page.click('#add-form button[type="submit"]');
    assert.match(await text(page.locator('#add-error')), /Informe o nome/);

    // 1) Aprovado direto
    const calc = await addSubject(page, 'Cálculo I');
    await setGrades(page, calc, ['8', '7,5', '6,5']);
    assert.equal(await text(calc.locator('.badge')), 'APROVADO!');
    assert.equal(await text(calc.locator('.average-value')), '7,33');
    assert.equal(await calc.locator('.final').isHidden(), true);

    await addSubject(page, 'cálculo i');
    assert.match(await text(page.locator('#add-error')), /Já existe/);
    await page.fill('#new-subject', '');

    // 2) Prova final (exemplo do enunciado: média 5,5 -> precisa 6,5)
    const fis = await addSubject(page, 'Física');
    await setGrades(page, fis, ['5', '6']);
    assert.equal(await text(fis.locator('.badge')), 'PROVA FINAL!');
    assert.equal(await text(fis.locator('.average-value')), '5,50');
    assert.match(await text(fis.locator('.final-needed')), /6,50/);

    // 3) Reprovação impossível (média 1,5 -> precisaria 10,5)
    const qui = await addSubject(page, 'Química');
    await setGrades(page, qui, ['1', '2']);
    assert.equal(await text(qui.locator('.badge')), 'REPROVADO');
    assert.match(await text(qui.locator('.message')), /não é mais matematicamente possível/);
    assert.equal(await qui.locator('.final').isHidden(), true);

    // 4) Validações de nota
    const prog = await addSubject(page, 'Programação');
    await setGrades(page, prog, ['11']);
    assert.match(await text(prog.locator('.grade-error')), /maior que 10/);
    assert.equal(await text(prog.locator('.badge')), 'SEM NOTAS');
    await prog.locator('.grade-input').first().fill('-2');
    assert.match(await text(prog.locator('.grade-error')), /menor que 0/);
    await prog.locator('.grade-input').first().fill('abc');
    assert.match(await text(prog.locator('.grade-error')), /número válido/);
    // vazio é ignorado no cálculo
    await setGrades(page, prog, ['9', '', '8']);
    assert.equal(await text(prog.locator('.average-value')), '8,50');
    assert.match(await text(prog.locator('.grades-count')), /1 vazia/);

    // Dashboard
    assert.equal(await text(page.locator('#stat-total')), '4');
    assert.equal(await text(page.locator('#stat-aprovado')), '2');
    assert.equal(await text(page.locator('#stat-prova-final')), '1');
    assert.equal(await text(page.locator('#stat-reprovado')), '1');

    // Prova final: 6,49 reprova, 6,5 aprova
    await fis.locator('.final-input').fill('6,49');
    assert.equal(await text(fis.locator('.badge')), 'REPROVADO');
    assert.match(await text(fis.locator('.final-result')), /5,99/);
    await fis.locator('.final-input').fill('6,5');
    assert.equal(await text(fis.locator('.badge')), 'APROVADO!');
    assert.match(await text(fis.locator('.final-result')), /6,00/);
    assert.equal(await text(fis.locator('.average-label')), 'MÉDIA FINAL');
    assert.equal(await text(fis.locator('.average-value')), '6,00');
    assert.equal(await text(page.locator('#stat-aprovado')), '3');
    assert.equal(await text(page.locator('#stat-prova-final')), '0');

    // Alterar nota atualiza tudo: Cálculo cai para prova final
    await calc.locator('.grade-input').nth(2).fill('3');
    assert.equal(await text(calc.locator('.badge')), 'PROVA FINAL!');
    assert.equal(await text(calc.locator('.average-value')), '6,16'); // 18,5/3 = 6,1666 (truncado)
    assert.match(await text(calc.locator('.final-needed')), /5,84/); // 12 - 6,1666 = 5,8333 -> 5,84
    await calc.locator('.grade-input').nth(2).fill('6,5');

    // Remover avaliação
    await prog.locator('[data-action="remove-grade"]').nth(1).click(); // remove a avaliação vazia (2ª)
    await page.waitForTimeout(400);
    assert.equal(await prog.locator('.grade-input').count(), 2);

    // Editar nome
    await qui.locator('[data-action="rename"]').click();
    await qui.locator('.name-input').fill('Química Geral');
    await qui.locator('.name-input').press('Enter');
    const quiRen = page.locator('.card', { has: page.locator('.subject-name', { hasText: 'Química Geral' }) });
    assert.equal(await quiRen.count(), 1);
    // Nome vazio não é aceito
    await quiRen.locator('[data-action="rename"]').click();
    await quiRen.locator('.name-input').fill('   ');
    await quiRen.locator('.name-input').press('Enter');
    assert.match(await text(quiRen.locator('.name-error')), /Informe o nome/);
    await quiRen.locator('.name-input').press('Escape');
    assert.equal(await text(quiRen.locator('.subject-name')), 'Química Geral');

    // Filtro pelo dashboard
    await page.click('.stat[data-filter="reprovado"]');
    assert.equal(await page.locator('.card:visible').count(), 1);
    await page.screenshot({ path: path.join(SHOTS, '02-filtro-reprovadas.png') });
    await page.click('.stat[data-filter="reprovado"]');
    assert.equal(await page.locator('.card:visible').count(), 4);

    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(SHOTS, '03-mobile.png'), fullPage: true });

    // Excluir com confirmação e desfazer
    await quiRen.locator('[data-action="delete"]').click();
    await page.click('#confirm-dialog button[value="cancel"]');
    assert.equal(await page.locator('.card').count(), 4);
    await quiRen.locator('[data-action="delete"]').click();
    await page.click('#confirm-ok');
    await page.waitForTimeout(450);
    assert.equal(await page.locator('.card').count(), 3);
    assert.equal(await text(page.locator('#stat-total')), '3');
    await page.click('.toast button');
    assert.equal(await page.locator('.card').count(), 4);
    await quiRen.locator('[data-action="delete"]').click();
    await page.click('#confirm-ok');
    await page.waitForTimeout(450);
    assert.equal(await page.locator('.card').count(), 3);

    // Persistência após recarregar a página
    const before = await page.evaluate(() => localStorage.getItem('minhas-notas:v1'));
    await page.reload();
    assert.equal(await page.locator('.card').count(), 3);
    assert.equal(await text(page.locator('#stat-total')), '3');
    const fisAfter = page.locator('.card', { has: page.locator('.subject-name', { hasText: 'Física' }) });
    assert.equal(await fisAfter.locator('.final-input').inputValue(), '6,5');
    assert.equal(await text(fisAfter.locator('.badge')), 'APROVADO!');
    assert.equal(await page.locator('.card', { hasText: 'Química' }).count(), 0);
    assert.equal(await page.evaluate(() => localStorage.getItem('minhas-notas:v1')), before);

    // Persistência após fechar e reabrir a aba
    await page.close();
    const page2 = await context.newPage();
    await page2.goto(url);
    assert.equal(await page2.locator('.card').count(), 3);

    // Desktop e tablet
    for (const [name, vp] of [['04-tablet', { width: 820, height: 1180 }], ['05-desktop', { width: 1440, height: 900 }]]) {
      const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1, storageState: await context.storageState() });
      const p = await ctx.newPage();
      p.on('pageerror', (e) => errors.push(e.message));
      await p.goto(url);
      assert.equal(await p.locator('.card').count(), 3);
      const fisCard = p.locator('.card', { has: p.locator('.subject-name', { hasText: 'Física' }) });
      await fisCard.locator('.final-input').fill('');
      await p.waitForTimeout(600);
      await p.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
      // Sem rolagem horizontal
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      assert.equal(overflow, false, `${name}: rolagem horizontal`);
      await ctx.close();
    }

    assert.deepEqual(errors, [], 'erros no console');
    console.log('✔ Todos os testes E2E passaram.');
  } finally {
    await browser.close();
    server.close();
  }
})().catch((err) => {
  console.error('✘ Falha no teste E2E:\n', err);
  process.exit(1);
});

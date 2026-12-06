'use strict';
/**
 * Teste ponta a ponta no navegador (Playwright): primeiro acesso → turma → alunos → chamada →
 * edição com salvamento automático → painel → calendário → relatório PDF/Excel → Assistente IA → backup.
 * Uso: npm run test:e2e   (requer o pacote "playwright" disponível)
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const PORT = 3900 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'freq-e2e-'));
const shots = path.join(__dirname, 'screenshots');
fs.mkdirSync(shots, { recursive: true });

async function waitServer() {
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(`${BASE}/api/setup`); if (r.ok) return; } catch { /* aguardando */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Servidor não iniciou');
}

(async () => {
  const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(__dirname, '..', 'server', 'index.js')], {
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DATA_DIR: tmp, HOJE: '2026-12-04', OPENAI_API_KEY: '' }, stdio: 'inherit',
  });
  let browser;
  const errors = [];
  const step = (s) => console.log(`✔ ${s}`);
  try {
    await waitServer();
    browser = await chromium.launch();
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, acceptDownloads: true });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('dialog', (d) => d.accept());

    // 1. Primeiro acesso
    await p.goto(BASE);
    await p.fill('input[name=escola]', 'Escola Teste');
    await p.fill('input[name=name]', 'Maria Secretária');
    await p.fill('input[name=username]', 'maria');
    await p.fill('input[name=password]', 'senha12345');
    await p.fill('input[name=password2]', 'senha12345');
    await p.click('button[type=submit]');
    await p.waitForSelector('.menu');
    step('configuração inicial e login');

    // 2. Turma
    await p.goto(`${BASE}/#/turmas`);
    await p.click('text=Nova turma');
    await p.fill('#f-name', '8º A');
    await p.fill('#f-grade', '8º ano');
    await p.fill('#f-year', '2026');
    await p.click('.modal .btn-primario');
    await p.waitForSelector('.turma-cartao:has-text("8º A")');
    step('turma criada');

    // 3. Alunos em lote
    await p.click('.turma-cartao:has-text("8º A") >> text=Ver alunos');
    await p.click('text=Adicionar vários');
    await p.fill('#f-texto', 'Ana Beatriz Souza\nBruno Henrique Lima\nCarla Mendes Rocha\nDavi Oliveira Santos\nElisa Prado Nunes');
    await p.click('.modal .btn-primario');
    await p.waitForSelector('text=5 aluno(s) encontrado(s)');
    step('5 alunos cadastrados em lote');

    // 4. Chamada
    await p.goto(`${BASE}/#/chamada`);
    await p.waitForSelector('.aluno-linha');
    await p.click('text=Marcar todos como presentes');
    await p.click('.aluno-linha:has-text("Bruno Henrique Lima") button[data-st=A]');
    await p.click('.aluno-linha:has-text("Carla Mendes Rocha") button[data-st=J]');
    await p.click('text=Finalizar e salvar chamada');
    await p.waitForSelector('text=Resumo da chamada');
    const resumo = await p.textContent('.resumo-chamada');
    assert.match(resumo, /5\s*Matriculados/);
    assert.match(resumo, /3\s*Presentes/);
    assert.match(resumo, /1\s*Ausentes/);
    assert.match(resumo, /1\s*Faltas justificadas/);
    assert.match(resumo, /80%\s*Frequência/);
    assert.match(await p.textContent('body'), /Bruno Henrique Lima/);
    await p.screenshot({ path: path.join(shots, 'chamada.png'), fullPage: true });
    step('chamada salva com resumo correto (3 P, 1 F, 1 FJ, 80%)');

    // 5. Edição com salvamento automático (sem duplicar)
    await p.reload();
    await p.waitForSelector('text=Chamada já registrada');
    await p.click('.aluno-linha:has-text("Davi Oliveira Santos") button[data-st=A]');
    await p.waitForSelector('text=Alterações salvas automaticamente', { timeout: 8000 });
    await p.waitForFunction(() => /2\s*Ausentes/.test(document.querySelector('.resumo-chamada').textContent));
    step('edição salva automaticamente');

    // 6. Painel
    await p.goto(`${BASE}/#/painel`);
    await p.waitForSelector('.kpi');
    const kpis = await p.textContent('.kpis');
    assert.match(kpis, /Presentes no dia\s*2/);
    assert.match(kpis, /Ausentes no dia\s*2/);
    assert.match(kpis, /Frequência do dia\s*60%/);
    await p.waitForSelector('canvas');
    await p.screenshot({ path: path.join(shots, 'painel.png'), fullPage: true });
    step('painel atualizado (2 presentes, 2 ausentes, 60%)');

    // 7. Calendário: feriado bloqueia chamada
    await p.goto(`${BASE}/#/calendario?data=2026-12-03`);
    await p.waitForSelector('.cal-dia .n');
    await p.click('text=Marcar data (feriado, férias…)');
    await p.fill('#f-description', 'Feriado municipal');
    await p.click('.modal .btn-primario');
    await p.waitForSelector('.cal-dia.feriado');
    await p.screenshot({ path: path.join(shots, 'calendario.png'), fullPage: true });
    await p.goto(`${BASE}/#/chamada?data=2026-12-03`);
    await p.waitForSelector('text=Não é possível registrar chamada em dia sem aula');
    step('feriado cadastrado e chamada bloqueada nesse dia');

    // 8. Relatórios: exportação
    await p.goto(`${BASE}/#/relatorios`);
    await p.waitForSelector('text=Quantidade de faltas por aluno');
    let [dl] = await Promise.all([p.waitForEvent('download'), p.click('text=Exportar PDF')]);
    assert.match(dl.suggestedFilename(), /\.pdf$/);
    const pdfPath = path.join(tmp, dl.suggestedFilename());
    await dl.saveAs(pdfPath);
    assert.equal(fs.readFileSync(pdfPath).subarray(0, 4).toString(), '%PDF');
    [dl] = await Promise.all([p.waitForEvent('download'), p.click('text=Exportar Excel')]);
    assert.match(dl.suggestedFilename(), /\.xlsx$/);
    step('relatório exportado em PDF e Excel');

    // 9. Ranking
    await p.goto(`${BASE}/#/ranking`);
    await p.waitForSelector('text=Ranking de alunos');
    const rk = await p.textContent('.card:has-text("Ranking de alunos")');
    assert.match(rk, /Bruno Henrique Lima/);
    assert.match(rk, /Davi Oliveira Santos/);
    step('ranking de faltas');

    // 10. Assistente IA
    await p.goto(`${BASE}/#/assistente`);
    await p.fill('.chat-entrada textarea', 'Quem faltou hoje?');
    await p.click('.chat-entrada .btn-primario');
    await p.waitForSelector('.msg-ia:not(.digitando)');
    const ans = await p.textContent('.msg-ia');
    assert.match(ans, /Bruno Henrique Lima/);
    assert.match(ans, /Davi Oliveira Santos/);
    await p.fill('.chat-entrada textarea', 'Como está a frequência neste mês?');
    await p.click('.chat-entrada .btn-primario');
    await p.waitForFunction(() => document.querySelectorAll('.msg-ia:not(.digitando)').length === 2);
    await p.waitForSelector('.conversa-item');
    await p.screenshot({ path: path.join(shots, 'assistente.png'), fullPage: false });
    step('assistente IA respondeu com dados reais e manteve a conversa');

    // 11. Backup
    await p.goto(`${BASE}/#/admin`);
    await p.click('text=Backup e restauração');
    [dl] = await Promise.all([p.waitForEvent('download'), p.click('text=Baixar backup agora')]);
    const bkPath = path.join(tmp, 'bk.json');
    await dl.saveAs(bkPath);
    const bk = JSON.parse(fs.readFileSync(bkPath, 'utf8'));
    assert.equal(bk.dados.students.length, 5);
    assert.equal(bk.dados.attendance_records.length, 5);
    step('backup completo baixado');

    // 12. Celular
    const m = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
    await m.context().addCookies((await ctx.cookies()).map((c) => ({ ...c })));
    await m.goto(`${BASE}/#/chamada?data=2026-12-04`);
    await m.waitForSelector('.aluno-linha');
    await m.screenshot({ path: path.join(shots, 'celular-chamada.png'), fullPage: true });
    await m.goto(`${BASE}/#/painel`);
    await m.waitForSelector('.kpi');
    await m.screenshot({ path: path.join(shots, 'celular-painel.png'), fullPage: true });
    step('layout para celular');

    assert.deepEqual(errors, [], `Erros de JavaScript na página: ${errors.join('; ')}`);
    console.log('\nTodos os testes ponta a ponta passaram.');
  } catch (e) {
    console.error('\nFALHOU:', e.message);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    srv.kill();
    setTimeout(() => fs.rmSync(tmp, { recursive: true, force: true }), 500);
  }
})();

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseGrade, evaluateSubject, formatCents } = require('../js/calc.js');

const subject = (values, finalExam = '') => ({
  name: 'Teste',
  grades: values.map((value, i) => ({ id: String(i), value: String(value) })),
  finalExam,
});

test('parseGrade aceita vírgula, ponto e inteiros', () => {
  assert.deepEqual(parseGrade('7,5'), { state: 'valid', cents: 750 });
  assert.deepEqual(parseGrade('7.25'), { state: 'valid', cents: 725 });
  assert.deepEqual(parseGrade('10'), { state: 'valid', cents: 1000 });
  assert.deepEqual(parseGrade('0'), { state: 'valid', cents: 0 });
  assert.deepEqual(parseGrade(',5'), { state: 'valid', cents: 50 });
  assert.deepEqual(parseGrade('8,'), { state: 'valid', cents: 800 });
  assert.deepEqual(parseGrade(' 6,05 '), { state: 'valid', cents: 605 });
});

test('parseGrade rejeita valores fora de 0–10 e formatos inválidos', () => {
  assert.equal(parseGrade('').state, 'empty');
  assert.equal(parseGrade('   ').state, 'empty');
  assert.equal(parseGrade(null).state, 'empty');
  for (const bad of ['-1', '10,01', '11', '100', 'abc', '7,555', '7,5,5', ',', '.', '1e1']) {
    assert.equal(parseGrade(bad).state, 'invalid', `deveria rejeitar "${bad}"`);
  }
  assert.match(parseGrade('-1').error, /menor que 0/);
  assert.match(parseGrade('10,5').error, /maior que 10/);
});

test('formatCents não sofre com ponto flutuante', () => {
  assert.equal(formatCents(755), '7,55');
  assert.equal(formatCents(700), '7,00');
  assert.equal(formatCents(5), '0,05');
  assert.equal(formatCents(1000), '10,00');
});

test('sem notas válidas -> pendente', () => {
  const r = evaluateSubject(subject(['', '']));
  assert.equal(r.status, 'pendente');
  assert.equal(r.averageCents, null);
  assert.equal(r.emptyCount, 2);
});

test('aprovação direta com média >= 7', () => {
  const r = evaluateSubject(subject([7, 7, 7]));
  assert.equal(r.status, 'aprovado');
  assert.equal(r.approvedBy, 'direta');
  assert.equal(r.averageCents, 700);

  const r2 = evaluateSubject(subject(['8,5', '9', '6']));
  assert.equal(r2.status, 'aprovado');
  assert.equal(r2.averageCents, 783); // 7,8333… truncado
});

test('0,1 + 0,2 sem erro de arredondamento', () => {
  // Em float, (0.1 + 0.2) / 2 = 0.15000000000000002
  const r = evaluateSubject(subject(['0,1', '0,2']));
  assert.equal(r.averageCents, 15);
  // 7,1 + 6,9 = 14 exatos -> média 7 -> aprovado (em float 7.1 + 6.9 = 14 mas há casos traiçoeiros)
  assert.equal(evaluateSubject(subject(['7,1', '6,9'])).status, 'aprovado');
  assert.equal(evaluateSubject(subject(['6,99', '7,01'])).status, 'aprovado');
});

test('média 6,999… não é exibida como 7,00 nem aprova', () => {
  const r = evaluateSubject(subject(['7', '7', '6,99']));
  assert.equal(r.status, 'prova-final');
  assert.equal(r.averageCents, 699);
});

test('exemplo do enunciado: média 5,5 precisa de 6,5', () => {
  const r = evaluateSubject(subject(['5,5']));
  assert.equal(r.status, 'prova-final');
  assert.equal(r.neededFinalCents, 650);

  const pass = evaluateSubject(subject(['5,5'], '6,5'));
  assert.equal(pass.status, 'aprovado');
  assert.equal(pass.approvedBy, 'final');
  assert.equal(pass.finalAverageCents, 600);

  const fail = evaluateSubject(subject(['5,5'], '6,49'));
  assert.equal(fail.status, 'reprovado');
  assert.equal(fail.finalAverageCents, 599);
});

test('nota necessária é arredondada para cima e garante aprovação', () => {
  // média = 16/3 = 5,3333… -> precisa de 6,6666… -> 6,67
  const r = evaluateSubject(subject([5, 5, 6]));
  assert.equal(r.neededFinalCents, 667);
  assert.equal(evaluateSubject(subject([5, 5, 6], '6,67')).status, 'aprovado');
  assert.equal(evaluateSubject(subject([5, 5, 6], '6,66')).status, 'reprovado');
});

test('nota necessária > 10 -> reprovado (impossível)', () => {
  const r = evaluateSubject(subject(['1,5']));
  assert.equal(r.status, 'reprovado');
  assert.equal(r.impossible, true);
  assert.equal(r.neededFinalCents, 1050);

  // limite: média 2 -> precisa exatamente de 10 -> ainda possível
  const edge = evaluateSubject(subject([2]));
  assert.equal(edge.status, 'prova-final');
  assert.equal(edge.neededFinalCents, 1000);
  assert.equal(evaluateSubject(subject([2], 10)).status, 'aprovado');
});

test('campos vazios e inválidos são ignorados no cálculo', () => {
  const r = evaluateSubject(subject(['8', '', '11', '6']));
  assert.equal(r.validCount, 2);
  assert.equal(r.emptyCount, 1);
  assert.equal(r.invalidCount, 1);
  assert.equal(r.averageCents, 700);
  assert.equal(r.status, 'aprovado');
});

test('prova final inválida não é considerada', () => {
  const r = evaluateSubject(subject(['5'], '12'));
  assert.equal(r.status, 'prova-final');
  assert.equal(r.finalExam.state, 'invalid');
});

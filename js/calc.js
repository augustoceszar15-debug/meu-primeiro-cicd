/**
 * Regras de cálculo de notas.
 *
 * Para evitar erros de arredondamento de ponto flutuante (ex.: 0,1 + 0,2),
 * todas as notas são convertidas para CENTÉSIMOS INTEIROS (7,55 -> 755)
 * e todas as comparações são feitas com aritmética inteira exata.
 *
 * Funciona no navegador (window.NotasCalc) e no Node (module.exports),
 * o que permite testar as regras com `node --test`.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.NotasCalc = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MAX_CENTS = 1000; // nota 10,00
  const DIRECT_APPROVAL_CENTS = 700; // média 7,00
  const FINAL_APPROVAL_CENTS = 600; // média final 6,00

  /**
   * Converte o texto digitado em uma nota.
   * Aceita vírgula ou ponto como separador decimal, até 2 casas.
   * @returns {{state: 'empty'} | {state: 'valid', cents: number} | {state: 'invalid', error: string}}
   */
  function parseGrade(raw) {
    const text = String(raw == null ? '' : raw).trim().replace(/\s+/g, '');
    if (text === '') return { state: 'empty' };

    const normalized = text.replace(',', '.');
    if (/^-/.test(normalized)) {
      return { state: 'invalid', error: 'A nota não pode ser menor que 0.' };
    }
    const match = /^(\d*)(?:\.(\d*))?$/.exec(normalized);
    if (!match || (match[1] === '' && (match[2] || '') === '')) {
      return { state: 'invalid', error: 'Digite um número válido (ex.: 7,5).' };
    }
    const intPart = match[1] || '0';
    const fracPart = match[2] || '';
    if (fracPart.length > 2) {
      return { state: 'invalid', error: 'Use no máximo 2 casas decimais.' };
    }
    if (intPart.replace(/^0+/, '').length > 2) {
      return { state: 'invalid', error: 'A nota não pode ser maior que 10.' };
    }
    const cents = parseInt(intPart, 10) * 100 + parseInt((fracPart + '00').slice(0, 2), 10);
    if (cents > MAX_CENTS) {
      return { state: 'invalid', error: 'A nota não pode ser maior que 10.' };
    }
    return { state: 'valid', cents };
  }

  /** Divisão inteira arredondada para cima (a >= 0, b > 0). */
  function ceilDiv(a, b) {
    return Math.floor((a + b - 1) / b);
  }

  /**
   * Formata centésimos no padrão brasileiro, sem passar por ponto flutuante.
   * 755 -> "7,55"; 700 -> "7,00"
   */
  function formatCents(cents) {
    const sign = cents < 0 ? '-' : '';
    const abs = Math.abs(cents);
    return sign + Math.floor(abs / 100) + ',' + String(abs % 100).padStart(2, '0');
  }

  /**
   * Avalia uma disciplina e devolve todos os resultados calculados.
   *
   * status:
   *  - 'pendente'    : nenhuma nota válida cadastrada
   *  - 'aprovado'    : média >= 7 (direto) ou média final >= 6 (após prova final)
   *  - 'prova-final' : média < 7 e a prova final ainda não foi lançada
   *  - 'reprovado'   : média final < 6, ou nota necessária > 10 (impossível)
   */
  function evaluateSubject(subject) {
    const grades = Array.isArray(subject && subject.grades) ? subject.grades : [];
    const gradeResults = grades.map((g) => parseGrade(g && g.value));

    let sum = 0;
    let count = 0;
    let emptyCount = 0;
    let invalidCount = 0;
    for (const r of gradeResults) {
      if (r.state === 'valid') { sum += r.cents; count += 1; }
      else if (r.state === 'empty') emptyCount += 1;
      else invalidCount += 1;
    }

    const finalExam = parseGrade(subject && subject.finalExam);

    const result = {
      gradeResults,
      validCount: count,
      emptyCount,
      invalidCount,
      sumCents: sum,
      averageCents: null, // média exibida (truncada em 2 casas)
      status: 'pendente',
      approvedBy: null, // 'direta' | 'final'
      neededFinalCents: null, // nota mínima na prova final (arredondada para cima)
      impossible: false,
      finalExam,
      finalAverageCents: null,
    };

    if (count === 0) return result;

    // Média exata = sum / count. Exibição truncada (nunca mostra 7,00 para 6,999…).
    result.averageCents = Math.floor(sum / count);

    // Aprovação direta: sum / count >= 7  <=>  sum >= 700 * count (exato)
    if (sum >= DIRECT_APPROVAL_CENTS * count) {
      result.status = 'aprovado';
      result.approvedBy = 'direta';
      return result;
    }

    // Nota necessária = 12 - média = (1200 * count - sum) / count, arredondada para cima
    // para garantir que tirar exatamente esse valor resulte em média final >= 6.
    const needed = ceilDiv(FINAL_APPROVAL_CENTS * 2 * count - sum, count);
    result.neededFinalCents = needed;

    if (needed > MAX_CENTS) {
      result.status = 'reprovado';
      result.impossible = true;
      return result;
    }

    if (finalExam.state !== 'valid') {
      result.status = 'prova-final';
      return result;
    }

    // Média final = (média + final) / 2 = (sum + count * final) / (2 * count)
    const numerator = sum + count * finalExam.cents;
    result.finalAverageCents = Math.floor(numerator / (2 * count));
    if (numerator >= FINAL_APPROVAL_CENTS * 2 * count) {
      result.status = 'aprovado';
      result.approvedBy = 'final';
    } else {
      result.status = 'reprovado';
    }
    return result;
  }

  return {
    MAX_CENTS,
    DIRECT_APPROVAL_CENTS,
    FINAL_APPROVAL_CENTS,
    parseGrade,
    evaluateSubject,
    formatCents,
  };
});

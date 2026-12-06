'use strict';
/** Períodos de referência calculados a partir da data atual (usados pela IA e pelo motor local). */
const D = require('../dates');

function presets(today = D.today()) {
  const y = Number(today.slice(0, 4));
  const ws = D.weekStart(today);
  const prevMonthRef = D.addMonths(D.monthStart(today), -1);
  const mk = (rotulo, from, to) => ({ rotulo, from, to });
  return {
    hoje: mk(`hoje (${D.fmtBR(today)})`, today, today),
    ontem: mk(`ontem (${D.fmtBR(D.addDays(today, -1))})`, D.addDays(today, -1), D.addDays(today, -1)),
    anteontem: mk(`anteontem (${D.fmtBR(D.addDays(today, -2))})`, D.addDays(today, -2), D.addDays(today, -2)),
    esta_semana: mk(`esta semana (${D.fmtBR(ws)} a ${D.fmtBR(D.addDays(ws, 6))})`, ws, D.addDays(ws, 6)),
    semana_passada: mk(`semana passada (${D.fmtBR(D.addDays(ws, -7))} a ${D.fmtBR(D.addDays(ws, -1))})`, D.addDays(ws, -7), D.addDays(ws, -1)),
    este_mes: mk(`${D.MESES[Number(today.slice(5, 7)) - 1]} de ${y}`, D.monthStart(today), D.monthEnd(today)),
    mes_passado: mk(`${D.MESES[Number(prevMonthRef.slice(5, 7)) - 1]} de ${prevMonthRef.slice(0, 4)}`, prevMonthRef, D.monthEnd(prevMonthRef)),
    este_ano: mk(`ano de ${y}`, `${y}-01-01`, `${y}-12-31`),
    ano_passado: mk(`ano de ${y - 1}`, `${y - 1}-01-01`, `${y - 1}-12-31`),
    primeiro_semestre: mk(`1º semestre de ${y}`, `${y}-01-01`, `${y}-06-30`),
    segundo_semestre: mk(`2º semestre de ${y}`, `${y}-07-01`, `${y}-12-31`),
    ultimos_3_meses: mk(`últimos 3 meses (${D.fmtBR(D.addMonths(D.monthStart(today), -2))} a ${D.fmtBR(today)})`, D.addMonths(D.monthStart(today), -2), today),
    ultimos_30_dias: mk(`últimos 30 dias`, D.addDays(today, -29), today),
  };
}

function monthRange(year, month) {
  const from = `${year}-${String(month).padStart(2, '0')}-01`;
  return { rotulo: `${D.MESES[month - 1]} de ${year}`, from, to: D.monthEnd(from) };
}

module.exports = { presets, monthRange };

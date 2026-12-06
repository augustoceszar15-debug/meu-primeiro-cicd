'use strict';
/** Utilitários de datas no formato ISO 'AAAA-MM-DD' (sem fuso — datas civis). */

const TZ = process.env.TZ_ESCOLA || 'America/Sao_Paulo';
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho',
  'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const DIAS_SEMANA = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira',
  'quinta-feira', 'sexta-feira', 'sábado'];

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidDate(s) {
  if (typeof s !== 'string' || !ISO_RE.test(s)) return false;
  const d = toUTC(s);
  return !Number.isNaN(d.getTime()) && fromUTC(d) === s;
}

function toUTC(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function fromUTC(d) {
  return d.toISOString().slice(0, 10);
}

/** Data de hoje no fuso da escola (pode ser fixada por HOJE=AAAA-MM-DD para testes). */
function today() {
  if (process.env.HOJE && isValidDate(process.env.HOJE)) return process.env.HOJE;
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date());
  const get = (t) => parts.find((p) => p.type === t).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function addDays(s, n) {
  const d = toUTC(s);
  d.setUTCDate(d.getUTCDate() + n);
  return fromUTC(d);
}

function addMonths(s, n) {
  const d = toUTC(s);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  const last = daysInMonth(d.getUTCFullYear(), d.getUTCMonth() + 1);
  d.setUTCDate(Math.min(day, last));
  return fromUTC(d);
}

function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }

/** 0 = domingo ... 6 = sábado */
function weekday(s) { return toUTC(s).getUTCDay(); }

/** Segunda-feira da semana de s (semana de segunda a domingo). */
function weekStart(s) {
  const wd = weekday(s);
  return addDays(s, wd === 0 ? -6 : 1 - wd);
}

function monthStart(s) { return s.slice(0, 8) + '01'; }
function monthEnd(s) {
  const [y, m] = s.split('-').map(Number);
  return `${s.slice(0, 8)}${String(daysInMonth(y, m)).padStart(2, '0')}`;
}

function diffDays(a, b) { return Math.round((toUTC(b) - toUTC(a)) / 86400000); }

/** Chave ISO da semana: 'AAAA-Www'. */
function isoWeekKey(s) {
  const d = toUTC(s);
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

/**
 * Converte um "período" em intervalo {from, to, label}.
 * period: 'dia' | 'semana' | 'mes' | 'ano' | 'personalizado'
 */
function resolvePeriod(period, ref, from, to) {
  ref = isValidDate(ref) ? ref : today();
  switch (period) {
    case 'dia': return { from: ref, to: ref, label: `dia ${fmtBR(ref)}` };
    case 'semana': {
      const ini = weekStart(ref);
      return { from: ini, to: addDays(ini, 6), label: `semana de ${fmtBR(ini)} a ${fmtBR(addDays(ini, 6))}` };
    }
    case 'mes': return { from: monthStart(ref), to: monthEnd(ref), label: `${MESES[Number(ref.slice(5, 7)) - 1]} de ${ref.slice(0, 4)}` };
    case 'ano': return { from: `${ref.slice(0, 4)}-01-01`, to: `${ref.slice(0, 4)}-12-31`, label: `ano de ${ref.slice(0, 4)}` };
    default: {
      if (!isValidDate(from) || !isValidDate(to)) throw new Error('Período personalizado exige datas inicial e final válidas.');
      if (from > to) [from, to] = [to, from];
      return { from, to, label: from === to ? `dia ${fmtBR(from)}` : `${fmtBR(from)} a ${fmtBR(to)}` };
    }
  }
}

function fmtBR(s) { return s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : ''; }

function* eachDay(from, to) {
  for (let d = from; d <= to; d = addDays(d, 1)) yield d;
}

module.exports = {
  TZ, MESES, DIAS_SEMANA, isValidDate, today, addDays, addMonths, daysInMonth, weekday,
  weekStart, monthStart, monthEnd, diffDays, isoWeekKey, resolvePeriod, fmtBR, eachDay,
};

/**
 * Compromisos de largo plazo: proyecto de vivienda (cuota inicial) y pagos anuales
 * (SOAT, tecnomecánica, impuesto vehicular, predial, seguros...).
 *
 * Funciones puras compartidas por la app, el motor contable y la API.
 *
 * housingProjects: [{
 *   id, name, developer, propertyValue, downPaymentTotal, paidAmount,
 *   monthlyInstallment, paymentDay, startDate, endDate, deliveryDate, subsidyAmount, notes
 * }]
 * annualPayments: [{
 *   id, name, category, amount, dueDate, frequencyMonths, lastPaidDate, notes
 * }]
 */

import { getLocalDateISO, normalizeText, parseLocalDate } from './financialMath.js';

export const ANNUAL_PAYMENT_PRESETS = Object.freeze([
  { name: 'SOAT', category: 'Transporte', keywords: ['soat'] },
  { name: 'Revisión técnico-mecánica', category: 'Transporte', keywords: ['tecnomecanica', 'tecno', 'revision tecnico'] },
  { name: 'Impuesto vehicular', category: 'Transporte', keywords: ['impuesto vehicular', 'impuesto del carro', 'impuesto de la moto', 'impuesto carro', 'impuesto moto'] },
  { name: 'Impuesto predial', category: 'Servicios', keywords: ['predial'] },
  { name: 'Seguro todo riesgo', category: 'Transporte', keywords: ['todo riesgo', 'seguro del carro', 'seguro carro'] },
  { name: 'Seguro de vida', category: 'Salud', keywords: ['seguro de vida'] },
  { name: 'Administración anual', category: 'Servicios', keywords: ['administracion anual'] },
  { name: 'Matrícula / Educación', category: 'Educación', keywords: ['matricula'] }
]);

export const FREQUENCY_OPTIONS = Object.freeze([
  { months: 12, label: 'Anual' },
  { months: 6, label: 'Semestral' },
  { months: 3, label: 'Trimestral' },
  { months: 24, label: 'Cada 2 años' }
]);

const DAY_MS = 24 * 60 * 60 * 1000;

function toNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function roundMoney(value) {
  return Math.round(value * 100) / 100;
}

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/**
 * Suma meses a una fecha 'YYYY-MM-DD' conservando el día (o el último día del mes si no existe).
 */
export function addMonthsISO(dateStr, months) {
  const base = parseLocalDate(dateStr);
  if (!base) return null;
  const targetMonth = base.getMonth() + months;
  const lastDay = new Date(base.getFullYear(), targetMonth + 1, 0).getDate();
  return getLocalDateISO(new Date(base.getFullYear(), targetMonth, Math.min(base.getDate(), lastDay)));
}

/** Días calendario desde referenceDate hasta dateStr (negativo si ya pasó). */
export function daysUntil(dateStr, referenceDate = new Date()) {
  const target = parseLocalDate(dateStr);
  if (!target) return null;
  return Math.round((startOfDay(target) - startOfDay(referenceDate)) / DAY_MS);
}

/** Meses de pago que quedan desde el mes de referenceDate hasta el de endDate (incluidos ambos). */
export function monthsUntil(dateStr, referenceDate = new Date()) {
  const target = parseLocalDate(dateStr);
  if (!target) return null;
  return (target.getFullYear() - referenceDate.getFullYear()) * 12 + (target.getMonth() - referenceDate.getMonth()) + 1;
}

/**
 * Siguiente vencimiento tras pagar: un ciclo después del vencimiento actual. Si se pagó tan tarde
 * que ese ciclo también quedó atrás (p. ej. SOAT vencido), cuenta desde la fecha de pago.
 */
export function nextDueDate(currentDueDate, paidDate, frequencyMonths = 12) {
  const freq = Math.max(1, parseInt(frequencyMonths, 10) || 12);
  const fromDue = currentDueDate ? addMonthsISO(currentDueDate, freq) : null;
  if (fromDue && (!paidDate || fromDue > paidDate)) return fromDue;
  return addMonthsISO(paidDate || getLocalDateISO(), freq);
}

export function findByName(list = [], name) {
  const target = normalizeText(String(name || ''));
  if (!target) return -1;
  return list.findIndex(item => item && normalizeText(String(item.name || '')) === target);
}

/**
 * Busca el pago anual al que se refiere un texto libre ("pagué el soat") por nombre o palabra clave.
 * @returns {number} índice o -1
 */
export function findAnnualPaymentByText(annualPayments = [], text) {
  const norm = normalizeText(String(text || ''));
  if (!norm) return -1;
  const byName = annualPayments.findIndex(p => p?.name && norm.includes(normalizeText(p.name)));
  if (byName !== -1) return byName;
  for (const preset of ANNUAL_PAYMENT_PRESETS) {
    if (!preset.keywords.some(k => norm.includes(k))) continue;
    const idx = annualPayments.findIndex(p => normalizeText(p?.name || '').includes(normalizeText(preset.name)) ||
      preset.keywords.some(k => normalizeText(p?.name || '').includes(k)));
    if (idx !== -1) return idx;
  }
  return -1;
}

/**
 * Resumen del proyecto de vivienda: cuánto falta, avance y si la cuota mensual alcanza
 * para terminar la cuota inicial a tiempo.
 */
export function summarizeHousingProject(project = {}, referenceDate = new Date()) {
  const downPaymentTotal = toNumber(project.downPaymentTotal);
  const paid = toNumber(project.paidAmount);
  const pending = Math.max(0, roundMoney(downPaymentTotal - paid));
  const progress = downPaymentTotal > 0 ? Math.min(100, (paid / downPaymentTotal) * 100) : 0;
  const monthlyInstallment = toNumber(project.monthlyInstallment);

  const rawMonths = project.endDate ? monthsUntil(project.endDate, referenceDate) : null;
  const monthsLeft = rawMonths === null ? null : Math.max(0, rawMonths);
  const requiredMonthly = monthsLeft && monthsLeft > 0 ? Math.ceil(pending / monthsLeft) : (pending > 0 && monthsLeft === 0 ? pending : 0);
  const projectedAtEnd = monthsLeft !== null ? paid + monthlyInstallment * monthsLeft : null;
  const gapAtEnd = projectedAtEnd !== null ? Math.max(0, roundMoney(downPaymentTotal - projectedAtEnd)) : null;

  let status = 'sin_fecha';
  if (pending <= 0) status = 'completado';
  else if (monthsLeft === 0) status = 'vencido';
  else if (monthsLeft !== null) status = gapAtEnd > 0 ? 'atrasado' : 'al_dia';

  const mortgageEstimate = Math.max(0, roundMoney(
    toNumber(project.propertyValue) - downPaymentTotal - toNumber(project.subsidyAmount)
  ));

  return {
    downPaymentTotal,
    paid,
    pending,
    progress,
    monthlyInstallment,
    monthsLeft,
    requiredMonthly,
    gapAtEnd,
    status,
    mortgageEstimate,
    daysToDelivery: project.deliveryDate ? daysUntil(project.deliveryDate, referenceDate) : null
  };
}

/**
 * Estado de cada pago anual (vencido / próximo / al día) y cuánto conviene apartar cada mes.
 */
export function summarizeAnnualPayments(annualPayments = [], referenceDate = new Date(), soonDays = 45) {
  const items = annualPayments.map(p => {
    const amount = toNumber(p.amount);
    const freq = Math.max(1, parseInt(p.frequencyMonths, 10) || 12);
    const days = p.dueDate ? daysUntil(p.dueDate, referenceDate) : null;
    const status = days === null ? 'sin_fecha' : days < 0 ? 'vencido' : days <= soonDays ? 'proximo' : 'al_dia';
    const monthsToDue = p.dueDate ? Math.max(1, monthsUntil(p.dueDate, referenceDate) || 1) : freq;
    return {
      ...p,
      amount,
      frequencyMonths: freq,
      daysUntilDue: days,
      status,
      // Promedio mensual del compromiso y lo que habría que apartar desde ya para llegar al vencimiento
      monthlyProvision: roundMoney(amount / freq),
      monthlyToReachDue: status === 'vencido' ? amount : roundMoney(amount / monthsToDue)
    };
  }).sort((a, b) => (a.daysUntilDue ?? Infinity) - (b.daysUntilDue ?? Infinity));

  return {
    items,
    totalYearly: roundMoney(items.reduce((s, i) => s + i.amount * (12 / i.frequencyMonths), 0)),
    monthlyProvision: roundMoney(items.reduce((s, i) => s + i.monthlyProvision, 0)),
    overdue: items.filter(i => i.status === 'vencido'),
    upcoming: items.filter(i => i.status === 'proximo')
  };
}

/** Normaliza un proyecto de vivienda que viene de un formulario. */
export function buildHousingProject(input = {}, generateId) {
  return {
    id: input.id || (generateId ? generateId() : `house_${Date.now()}`),
    name: String(input.name || 'Mi apartamento').trim(),
    developer: String(input.developer || '').trim(),
    propertyValue: toNumber(input.propertyValue),
    downPaymentTotal: toNumber(input.downPaymentTotal),
    paidAmount: toNumber(input.paidAmount),
    monthlyInstallment: toNumber(input.monthlyInstallment),
    paymentDay: Math.min(31, Math.max(1, parseInt(input.paymentDay, 10) || 5)),
    startDate: input.startDate || '',
    endDate: input.endDate || '',
    deliveryDate: input.deliveryDate || '',
    subsidyAmount: toNumber(input.subsidyAmount),
    notes: String(input.notes || '').trim()
  };
}

/** Normaliza un pago anual que viene de un formulario. */
export function buildAnnualPayment(input = {}, generateId) {
  return {
    id: input.id || (generateId ? generateId() : `annual_${Date.now()}`),
    name: String(input.name || '').trim(),
    category: input.category || 'Otros',
    amount: toNumber(input.amount),
    dueDate: input.dueDate || '',
    frequencyMonths: Math.max(1, parseInt(input.frequencyMonths, 10) || 12),
    lastPaidDate: input.lastPaidDate || '',
    notes: String(input.notes || '').trim()
  };
}

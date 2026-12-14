/**
 * Pronóstico de pagos — FinAI
 *
 * Proyecta, a partir del estado financiero, qué hay que pagar y cuándo:
 *  - extractos de tarjeta pendientes y los próximos según la fecha de corte de cada tarjeta,
 *  - cuotas de créditos, servicios fijos, cuota inicial de vivienda y pagos anuales,
 *  - las quincenas que entran.
 * Con eso calcula el saldo proyectado día a día, cuánto se puede gastar con tarjetas este ciclo
 * sin quedar en rojo y un plan de qué pagar con cada pago de nómina.
 *
 * Funciones puras (sin React ni red) para usarlas en la app, el bot de Telegram y el asesor.
 * Todas las fechas son 'YYYY-MM-DD' en calendario local.
 */

import { calculateInstallmentPayment, getLocalDateISO, parseLocalDate } from './financialMath.js';
import { summarizeHousingProject } from './commitments.js';

export const DEFAULT_PAY_DAYS = Object.freeze([30]);
export const DEFAULT_BILL_DAY = 10;
const HORIZON_MONTHS = 2;

// Prioridad al repartir la plata: lo que trae reporte a centrales o multas va primero.
const PRIORITY = Object.freeze({ loan: 1, annual: 2, card: 3, housing: 4, bill: 5, card_next: 6 });

/* ----------------------------- fechas ----------------------------- */

function toNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function roundMoney(value) {
  return Math.round(value);
}

function daysInMonth(year, month0) {
  return new Date(year, month0 + 1, 0).getDate();
}

/** Fecha del día `day` en el mes (año, mes 0-based), ajustada al último día si el mes es más corto. */
function dateInMonth(year, month0, day) {
  const normalized = new Date(year, month0, 1);
  const y = normalized.getFullYear();
  const m = normalized.getMonth();
  const d = Math.min(Math.max(1, parseInt(day, 10) || 1), daysInMonth(y, m));
  return getLocalDateISO(new Date(y, m, d));
}

/** Primera fecha con ese día del mes que sea estrictamente posterior a `fromISO`. */
export function nextDayOfMonthAfter(fromISO, day) {
  const from = parseLocalDate(fromISO);
  if (!from) return null;
  for (let offset = 0; offset < 3; offset++) {
    const candidate = dateInMonth(from.getFullYear(), from.getMonth() + offset, day);
    if (candidate > fromISO) return candidate;
  }
  return null;
}

/** Última fecha con ese día del mes en o antes de `fromISO`. */
function previousDayOfMonthOnOrBefore(fromISO, day) {
  const from = parseLocalDate(fromISO);
  const sameMonth = dateInMonth(from.getFullYear(), from.getMonth(), day);
  return sameMonth <= fromISO ? sameMonth : dateInMonth(from.getFullYear(), from.getMonth() - 1, day);
}

function endOfMonthOffset(fromISO, monthsAhead) {
  const from = parseLocalDate(fromISO);
  return getLocalDateISO(new Date(from.getFullYear(), from.getMonth() + monthsAhead + 1, 0));
}

function sameName(a, b) {
  return String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
}

/* ----------------------------- tarjetas ----------------------------- */

function paymentsAfter(transactions, type, targetName, afterISO) {
  return transactions
    .filter(t => t && t.type === type && sameName(t.targetName, targetName) && (t.date || '') > afterISO)
    .reduce((sum, t) => sum + toNumber(t.amount), 0);
}

/** Estado del último extracto (o cuenta de cobro) descontando los pagos hechos después del corte. */
function pendingStatement(statement, payments, todayISO) {
  if (!statement || !statement.dueDate || !(toNumber(statement.totalDue) > 0 || toNumber(statement.minDue) > 0)) {
    return null;
  }
  const totalDue = toNumber(statement.totalDue);
  const minDue = toNumber(statement.minDue) || totalDue;
  const pendingMin = Math.max(0, roundMoney(minDue - payments));
  const pendingTotal = Math.max(0, roundMoney(totalDue - payments));
  let status = 'pendiente';
  if (pendingMin === 0) status = pendingTotal === 0 ? 'pagado' : 'minimo_pagado';
  else if (statement.dueDate < todayISO) status = 'vencido';
  return {
    cutoffDate: statement.cutoffDate || '',
    dueDate: statement.dueDate,
    totalDue,
    minDue,
    paid: roundMoney(payments),
    pendingMin,
    pendingTotal,
    status
  };
}

function installmentTotal(item, remaining) {
  if (remaining <= 0) return 0;
  return calculateInstallmentPayment({ ...item, remainingInstallments: remaining }).total;
}

/**
 * Proyecta los próximos extractos de una tarjeta según su fecha de corte.
 * El mínimo estimado de cada ciclo = compras a 1 cuota del ciclo + cuota del mes de cada diferido.
 */
export function projectCard(card = {}, transactions = [], todayISO = getLocalDateISO(), horizonEnd = endOfMonthOffset(todayISO, HORIZON_MONTHS - 1), plannedCharges = []) {
  const cutoffDay = parseInt(card.cutoffDay, 10) || 30;
  const paymentDay = parseInt(card.paymentDay, 10) || 15;
  const dueAfter = cutoffISO => nextDayOfMonthAfter(cutoffISO, paymentDay);

  const statementPayments = card.lastStatement?.cutoffDate
    ? paymentsAfter(transactions, 'card_payment', card.name, card.lastStatement.cutoffDate)
    : 0;
  const pending = pendingStatement(card.lastStatement, statementPayments, todayISO);

  // Corte base: el del último extracto conocido o, si no hay, el último corte que ya pasó.
  const baseCutoff = card.lastStatement?.cutoffDate || previousDayOfMonthOnOrBefore(todayISO, cutoffDay);
  const cardTxs = transactions.filter(t => t && t.type === 'expense' && sameName(t.targetName, card.name));

  // Ciclos desde el corte base hasta que el vencimiento pase el horizonte. Si el extracto conocido
  // es viejo, los ciclos que ya cerraron sin datos también se estiman (y salen como vencidos).
  const cutoffs = [];
  let previous = baseCutoff;
  for (let guard = 0; guard < 24; guard++) {
    const next = nextDayOfMonthAfter(previous, cutoffDay);
    if (!next) break;
    cutoffs.push({ from: previous, to: next });
    if (dueAfter(next) > horizonEnd) break;
    previous = next;
  }

  const cycleIndexOf = dateISO => cutoffs.findIndex(c => dateISO > c.from && dateISO <= c.to);

  const projected = cutoffs.map((cycle, idx) => {
    const k = idx + 1;
    const singlePurchases = cardTxs
      .filter(t => (parseInt(t.installments, 10) || 1) <= 1 && t.date > cycle.from && t.date <= cycle.to)
      .reduce((sum, t) => sum + toNumber(t.amount), 0)
      + plannedCharges
        .filter(p => p.date > cycle.from && p.date <= cycle.to)
        .reduce((sum, p) => sum + toNumber(p.amount), 0);

    let deferredInstallments = 0;
    for (const item of card.deferredPurchases || []) {
      const installments = parseInt(item.installments, 10) || 1;
      const itemDate = item.date || '';
      let firstCycle = 0; // 0 = ya facturado antes del corte base
      if (itemDate && itemDate > baseCutoff) {
        const idx = cycleIndexOf(itemDate);
        if (idx === -1) continue; // compra posterior al horizonte
        firstCycle = idx + 1;
      }
      let remaining;
      if (firstCycle === 0) {
        remaining = (parseInt(item.remainingInstallments, 10) || 0) - (k - 1);
      } else if (k >= firstCycle) {
        remaining = installments - (k - firstCycle);
      } else {
        remaining = 0;
      }
      deferredInstallments += installmentTotal(item, Math.min(remaining, installments));
    }

    const estimatedMin = roundMoney(singlePurchases + deferredInstallments);
    return {
      cutoffDate: cycle.to,
      dueDate: dueAfter(cycle.to),
      open: cycle.to >= todayISO,
      singlePurchases: roundMoney(singlePurchases),
      deferredInstallments: roundMoney(deferredInstallments),
      estimatedMin
    };
  });

  const limit = toNumber(card.limit);
  const balance = toNumber(card.balance);
  const rates = (card.deferredPurchases || []).map(d => toNumber(d.interestRate)).filter(r => r > 0);
  return {
    name: card.name,
    last4: card.last4 || '',
    limit,
    balance: roundMoney(balance),
    available: limit > 0 ? Math.max(0, roundMoney(limit - balance)) : 0,
    interestRate: rates.length ? Math.max(...rates) : 0,
    pending,
    cycles: projected
  };
}

/* ----------------------------- créditos ----------------------------- */

export function projectLoan(loan = {}, transactions = [], todayISO = getLocalDateISO(), horizonEnd) {
  const paymentDay = parseInt(loan.paymentDay, 10) || 5;
  const monthly = toNumber(loan.monthlyPayment);
  const statementPayments = loan.lastStatement?.cutoffDate
    ? paymentsAfter(transactions, 'loan_payment', loan.name, loan.lastStatement.cutoffDate)
    : 0;
  const pending = pendingStatement(loan.lastStatement, statementPayments, todayISO);

  // Si hay cuenta de cobro, las cuotas siguientes empiezan después de su vencimiento.
  let cursor = pending ? pending.dueDate : getLocalDateISO(new Date(parseLocalDate(todayISO).getTime() - 86400000));
  // Sin cuenta de cobro: la cuota de este mes ya pagada no se vuelve a pedir.
  const paidThisMonth = !pending && transactions.some(t => t && t.type === 'loan_payment' && sameName(t.targetName, loan.name)
    && (t.date || '').slice(0, 7) === todayISO.slice(0, 7));
  const upcoming = [];
  while (monthly > 0) {
    const next = nextDayOfMonthAfter(cursor, paymentDay);
    if (!next || next > horizonEnd) break;
    if (!(paidThisMonth && next.slice(0, 7) === todayISO.slice(0, 7))) {
      upcoming.push({ dueDate: next, amount: roundMoney(monthly) });
    }
    cursor = next;
  }
  return {
    name: loan.name,
    balance: roundMoney(toNumber(loan.balance)),
    monthlyPayment: roundMoney(monthly),
    interestRate: toNumber(loan.interestRate),
    pending,
    upcoming
  };
}

/* ----------------------------- ingresos ----------------------------- */

function normalizePayDays(settings) {
  const days = (settings?.payDays || DEFAULT_PAY_DAYS)
    .map(d => parseInt(d, 10))
    .filter(d => d >= 1 && d <= 31);
  return days.length ? [...new Set(days)].sort((a, b) => a - b) : [...DEFAULT_PAY_DAYS];
}

function incomeReceivedNear(transactions, dateISO) {
  const target = parseLocalDate(dateISO).getTime();
  return transactions.some(t => {
    if (!t || t.type !== 'income') return false;
    const d = parseLocalDate(t.date);
    return d && Math.abs(d.getTime() - target) <= 4 * 86400000
      && /n[oó]mina|salario|sueldo|quincena|pago de n/i.test(t.description || '');
  });
}

/* ----------------------------- pronóstico ----------------------------- */

/**
 * @param {object} state - estado financiero (balance, cards, vehicleLoans, recurringBills, ...)
 * @param {{ referenceDate?: Date, months?: number }} [options]
 */
export function buildForecast(state = {}, options = {}) {
  const referenceDate = options.referenceDate || new Date();
  const todayISO = getLocalDateISO(referenceDate);
  const months = options.months || HORIZON_MONTHS;
  const horizonEnd = endOfMonthOffset(todayISO, months - 1);
  const transactions = state.transactions || [];
  const events = [];

  const pushEvent = event => {
    const amount = roundMoney(event.amount);
    if (amount <= 0) return;
    const overdue = event.dueDate < todayISO;
    events.push({ ...event, amount, overdue, date: overdue ? todayISO : event.dueDate });
  };

  // Ingresos: quincenas o pago mensual.
  const payDays = normalizePayDays(state.forecastSettings);
  const salary = toNumber(state.fixedSalary);
  const perPayment = payDays.length ? salary / payDays.length : 0;
  const incomes = [];
  if (perPayment > 0) {
    let cursor = getLocalDateISO(new Date(parseLocalDate(todayISO).getTime() - 86400000));
    for (let guard = 0; guard < 12; guard++) {
      const candidates = payDays.map(d => nextDayOfMonthAfter(cursor, d)).filter(Boolean).sort();
      const next = candidates[0];
      if (!next || next > horizonEnd) break;
      if (!(next === todayISO && incomeReceivedNear(transactions, next))) {
        incomes.push({ date: next, amount: roundMoney(perPayment), label: 'Nómina' });
      }
      cursor = next;
    }
  }

  // Servicios y pagos fijos del mes (los que se pagan con tarjeta van al extracto de esa tarjeta).
  const plannedCharges = new Map();
  for (const bill of state.recurringBills || []) {
    const amount = toNumber(bill.amount);
    if (amount <= 0) continue;
    const day = parseInt(bill.day, 10) || DEFAULT_BILL_DAY;
    const keyword = String(bill.keyword || '').toLowerCase();
    let cursor = getLocalDateISO(new Date(parseLocalDate(todayISO).getFullYear(), parseLocalDate(todayISO).getMonth(), 0));
    for (let guard = 0; guard < months + 1; guard++) {
      const due = nextDayOfMonthAfter(cursor, day);
      if (!due || due > horizonEnd) break;
      cursor = due;
      const month = due.slice(0, 7);
      const paid = keyword && transactions.some(t => t && t.type === 'expense' && (t.date || '').startsWith(month)
        && String(t.description || '').toLowerCase().includes(keyword));
      if (paid) continue;
      // Un servicio de este mes cuyo día ya pasó sin registro se asume pendiente para hoy (no vencido:
      // no sabemos si se pagó por fuera de la app).
      const dueDate = due < todayISO ? todayISO : due;
      if (bill.cardName) {
        // Se paga con tarjeta: no sale de la cuenta ese día, se suma al extracto de esa tarjeta.
        const key = String(bill.cardName).trim().toLowerCase();
        if (!plannedCharges.has(key)) plannedCharges.set(key, []);
        plannedCharges.get(key).push({ date: dueDate, amount, label: bill.name });
        continue;
      }
      pushEvent({ kind: 'bill', target: bill.name, dueDate, amount, label: bill.name, estimated: true });
    }
  }

  // Tarjetas.
  const cards = (state.cards || []).map(card =>
    projectCard(card, transactions, todayISO, horizonEnd, plannedCharges.get(String(card.name || '').trim().toLowerCase()) || []));
  for (const card of cards) {
    if (card.pending && card.pending.pendingMin > 0) {
      pushEvent({
        kind: 'card', target: card.name, dueDate: card.pending.dueDate,
        amount: card.pending.pendingMin, label: `${card.name}: pago mínimo`,
        detail: `Pago total ${card.pending.pendingTotal.toLocaleString('es-CO')}`
      });
    }
    for (const cycle of card.cycles) {
      if (cycle.dueDate > horizonEnd) continue;
      // Si el extracto conocido es este mismo ciclo, no lo cuentes dos veces.
      if (card.pending && card.pending.cutoffDate === cycle.cutoffDate) continue;
      pushEvent({
        kind: 'card_next', target: card.name, dueDate: cycle.dueDate, amount: cycle.estimatedMin,
        label: `${card.name}: extracto del corte ${cycle.cutoffDate}`, estimated: true
      });
    }
  }

  // Créditos.
  const loans = (state.vehicleLoans || []).map(loan => projectLoan(loan, transactions, todayISO, horizonEnd));
  for (const loan of loans) {
    if (loan.pending && loan.pending.pendingMin > 0) {
      pushEvent({ kind: 'loan', target: loan.name, dueDate: loan.pending.dueDate, amount: loan.pending.pendingMin, label: `${loan.name}` });
    }
    for (const u of loan.upcoming) {
      pushEvent({ kind: 'loan', target: loan.name, dueDate: u.dueDate, amount: u.amount, label: `${loan.name}: cuota` });
    }
  }

  // Cuota inicial de vivienda.
  for (const project of state.housingProjects || []) {
    const summary = summarizeHousingProject(project, referenceDate);
    const monthly = Math.min(toNumber(project.monthlyInstallment), summary.pending);
    if (monthly <= 0) continue;
    const day = parseInt(project.paymentDay, 10) || 5;
    let cursor = getLocalDateISO(new Date(parseLocalDate(todayISO).getFullYear(), parseLocalDate(todayISO).getMonth(), 0));
    for (let guard = 0; guard < months + 1; guard++) {
      const due = nextDayOfMonthAfter(cursor, day);
      if (!due || due > horizonEnd) break;
      cursor = due;
      const paid = transactions.some(t => t && t.type === 'housing_payment' && sameName(t.targetName, project.name)
        && (t.date || '').startsWith(due.slice(0, 7)));
      if (!paid) pushEvent({ kind: 'housing', target: project.name, dueDate: due, amount: monthly, label: `Cuota inicial: ${project.name}` });
    }
  }

  // Pagos anuales (SOAT, impuestos...) que vencen en el horizonte o ya vencieron.
  for (const item of state.annualPayments || []) {
    if (!item.dueDate || item.dueDate > horizonEnd) continue;
    pushEvent({ kind: 'annual', target: item.name, dueDate: item.dueDate, amount: toNumber(item.amount), label: item.name });
  }

  events.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (PRIORITY[a.kind] || 9) - (PRIORITY[b.kind] || 9)));

  // Saldo proyectado día a día (en un mismo día entra la nómina antes de pagar).
  const timeline = [
    ...incomes.map(i => ({ ...i, kind: 'income' })),
    ...events
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.kind === 'income' ? -1 : b.kind === 'income' ? 1 : 0)));

  let running = toNumber(state.balance);
  let lowest = { amount: running, date: todayISO };
  const timelineWithBalance = timeline.map(item => {
    running += item.kind === 'income' ? item.amount : -item.amount;
    if (running < lowest.amount) lowest = { amount: roundMoney(running), date: item.date };
    return { ...item, balanceAfter: roundMoney(running) };
  });

  // Totales por mes.
  const monthsSummary = [];
  for (let m = 0; m < months; m++) {
    const end = endOfMonthOffset(todayISO, m);
    const key = end.slice(0, 7);
    const inMonth = timelineWithBalance.filter(t => t.date.startsWith(key));
    const income = inMonth.filter(t => t.kind === 'income').reduce((s, t) => s + t.amount, 0);
    const outflow = inMonth.filter(t => t.kind !== 'income').reduce((s, t) => s + t.amount, 0);
    monthsSummary.push({ month: key, income: roundMoney(income), outflow: roundMoney(outflow), net: roundMoney(income - outflow) });
  }

  const overdue = events.filter(e => e.overdue);
  const plan = buildPaydayPlan(toNumber(state.balance), incomes, events, todayISO);

  // Lo que se puede gastar con tarjetas este ciclo sin quedar en rojo: lo que sobra en el peor punto.
  const spendingCapacity = Math.max(0, roundMoney(lowest.amount));
  const cardCapacity = cards.map(c => ({ name: c.name, capacity: Math.min(spendingCapacity, c.available), available: c.available }));

  const forecast = {
    today: todayISO,
    horizonEnd,
    balance: roundMoney(toNumber(state.balance)),
    payDays,
    incomes,
    events,
    timeline: timelineWithBalance,
    lowest,
    months: monthsSummary,
    cards,
    loans,
    overdue,
    overdueTotal: roundMoney(overdue.reduce((s, e) => s + e.amount, 0)),
    plan,
    spendingCapacity,
    cardCapacity
  };
  forecast.recommendations = buildRecommendations(forecast);
  return forecast;
}

/**
 * Reparte la plata de cada pago de nómina: primero lo vencido (por gravedad), luego lo que vence
 * antes del siguiente pago, en orden de fecha. Lo que no alcanza pasa al siguiente pago.
 */
export function buildPaydayPlan(startBalance, incomes, events, todayISO) {
  const windows = [{ date: todayISO, income: 0, label: 'Con lo que tienes hoy' }, ...incomes.map(i => ({ date: i.date, income: i.amount, label: 'Nómina' }))];
  const queue = [];
  let cash = startBalance;
  const result = [];

  windows.forEach((w, idx) => {
    const nextStart = windows[idx + 1]?.date || '9999-12-31';
    cash += w.income;
    events
      .filter(e => (idx === 0 ? e.date < nextStart : e.date >= w.date && e.date < nextStart))
      .forEach(e => queue.push({ ...e, remaining: e.amount }));

    queue.sort((a, b) => {
      if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
      if (a.overdue && b.overdue) return (PRIORITY[a.kind] || 9) - (PRIORITY[b.kind] || 9);
      return a.date < b.date ? -1 : a.date > b.date ? 1 : (PRIORITY[a.kind] || 9) - (PRIORITY[b.kind] || 9);
    });

    const payments = [];
    for (const item of queue) {
      if (item.remaining <= 0 || cash <= 0) continue;
      const pay = Math.min(cash, item.remaining);
      payments.push({ label: item.label, kind: item.kind, amount: roundMoney(pay), partial: pay < item.remaining, dueDate: item.dueDate, overdue: item.overdue });
      item.remaining -= pay;
      cash -= pay;
    }
    for (let i = queue.length - 1; i >= 0; i--) if (queue[i].remaining <= 0.5) queue.splice(i, 1);

    if (w.income > 0 || payments.length || idx === 0) {
      result.push({
        date: w.date,
        label: w.label,
        income: roundMoney(w.income),
        payments,
        leftover: roundMoney(Math.max(0, cash)),
        unpaid: queue.map(q => ({ label: q.label, amount: roundMoney(q.remaining), dueDate: q.dueDate, overdue: q.overdue || q.dueDate < w.date }))
      });
    }
  });
  return result;
}

function money(value) {
  return `$${Math.round(value).toLocaleString('es-CO')}`;
}

function buildRecommendations(f) {
  const recs = [];
  const unpaidAtEnd = f.plan.length ? f.plan[f.plan.length - 1].unpaid : [];
  const shortfall = unpaidAtEnd.reduce((s, u) => s + u.amount, 0);

  if (f.overdue.length) {
    const top = [...f.overdue].sort((a, b) => (PRIORITY[a.kind] || 9) - (PRIORITY[b.kind] || 9));
    recs.push({
      level: 'alta',
      text: `Tienes ${money(f.overdueTotal)} vencidos. Paga primero en este orden: ${top.map(e => `${e.label} (${money(e.amount)})`).join(', ')}. Los créditos y tarjetas en mora generan intereses de mora y pueden reportarte a centrales de riesgo.`
    });
  }

  const soat = f.overdue.find(e => e.kind === 'annual' && /soat/i.test(e.label));
  if (soat) {
    recs.push({ level: 'alta', text: 'El SOAT está vencido: manejar sin SOAT tiene multa e inmovilización del carro. Renuévalo antes de volver a usarlo.' });
  }

  if (shortfall > 0) {
    recs.push({
      level: 'alta',
      text: `Con la nómina de aquí a ${f.horizonEnd} no alcanzas a cubrir todo: faltan ${money(shortfall)}. Opciones: diferir a más cuotas las compras a 1 cuota de la tarjeta con el mínimo más alto, pedir un acuerdo de pago para lo vencido y no hacer compras nuevas con tarjeta hasta ponerte al día.`
    });
  }

  if (f.spendingCapacity > 0) {
    recs.push({
      level: 'media',
      text: `Puedes gastar hasta ${money(f.spendingCapacity)} con tarjetas en este ciclo (a 1 cuota) y pagarlo el otro mes sin quedar en rojo, siempre que pagues lo que está en el plan.`
    });
  } else {
    recs.push({
      level: 'media',
      text: 'No uses las tarjetas este ciclo: con lo que ya debes, cada compra nueva aumenta lo que no alcanzas a pagar el otro mes.'
    });
  }

  // Excedente: a la deuda más cara.
  const lastLeftover = f.plan.length ? f.plan[f.plan.length - 1].leftover : 0;
  const debts = [
    ...f.cards.filter(c => c.balance > 0 && c.interestRate > 0).map(c => ({ name: c.name, rate: c.interestRate })),
    ...f.loans.filter(l => l.balance > 0 && l.interestRate > 0).map(l => ({ name: l.name, rate: l.interestRate }))
  ].sort((a, b) => b.rate - a.rate);
  if (lastLeftover > 0 && shortfall === 0 && debts.length) {
    recs.push({
      level: 'baja',
      text: `Si te sobra plata después del plan, abónala a ${debts[0].name} (la deuda más cara, ${debts[0].rate.toFixed(1)}% E.A.) y guarda un colchón para imprevistos.`
    });
  }

  return recs;
}

/** Resumen en texto plano para el bot de Telegram y el asesor. */
export function forecastToText(f, { maxEvents = 12 } = {}) {
  const lines = [];
  lines.push(`Pronóstico al ${f.today} (hasta ${f.horizonEnd})`);
  lines.push(`Saldo hoy: ${money(f.balance)}. Punto más bajo: ${money(f.lowest.amount)} el ${f.lowest.date}.`);
  for (const m of f.months) {
    lines.push(`${m.month}: entra ${money(m.income)}, sale ${money(m.outflow)} → ${m.net >= 0 ? 'sobran' : 'faltan'} ${money(Math.abs(m.net))}.`);
  }
  if (f.overdue.length) lines.push(`Vencido hoy: ${money(f.overdueTotal)}.`);
  lines.push('Próximos pagos:');
  f.events.slice(0, maxEvents).forEach(e => {
    lines.push(`- ${e.overdue ? 'VENCIDO' : e.date}: ${e.label} ${money(e.amount)}${e.estimated ? ' (estimado)' : ''}`);
  });
  lines.push(`Puedes gastar con tarjetas este ciclo: ${money(f.spendingCapacity)}.`);
  if (f.recommendations.length) {
    lines.push('Recomendaciones:');
    f.recommendations.forEach(r => lines.push(`- ${r.text}`));
  }
  return lines.join('\n');
}

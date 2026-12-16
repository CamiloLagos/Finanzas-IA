/**
 * Diagnóstico financiero para el widget de iPhone (semáforo + presupuesto diario + vencimientos).
 * Función pura y determinista sin costo de IA.
 */
import { calculateInstallmentPayment, getDaysInMonth, parseLocalDate } from '../shared/financialMath.js';
import { isSameName } from '../shared/transactionEngine.js';
import { buildForecast } from '../shared/forecast.js';

function roundMoney(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function formatCOP(value) {
  return new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    maximumFractionDigits: 0
  }).format(Math.round(Number(value) || 0));
}

function getTodayParts(timeZone, now = new Date()) {
  const dateStr = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(now);
  const [y, m, d] = dateStr.split('-').map(Number);
  return { dateStr, monthStr: dateStr.slice(0, 7), year: y, month: m, day: d };
}

function computeDaysUntilPaymentDay(paymentDay, year, month, todayDay) {
  const daysThisMonth = getDaysInMonth(year, month);
  const rawDay = Math.max(1, parseInt(paymentDay, 10) || 5);
  const clampedThisMonth = Math.min(rawDay, daysThisMonth);
  if (clampedThisMonth >= todayDay) {
    return { paymentDay: clampedThisMonth, daysUntil: clampedThisMonth - todayDay };
  }
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  const clampedNext = Math.min(rawDay, getDaysInMonth(nextYear, nextMonth));
  return {
    paymentDay: clampedNext,
    daysUntil: (daysThisMonth - todayDay) + clampedNext
  };
}

function shortDate(iso) {
  const d = parseLocalDate(iso);
  return d ? d.toLocaleDateString('es-CO', { day: 'numeric', month: 'short' }).replace('.', '') : iso;
}

/** Versión compacta del pronóstico para el widget (pocos bytes, solo lo que se pinta). */
export function summarizeForecast(forecast) {
  const nextPay = forecast.plan.find(w => w.income > 0) || null;
  return {
    overdueTotal: roundMoney(forecast.overdueTotal),
    overdueCount: forecast.overdue.length,
    spendingCapacity: roundMoney(forecast.spendingCapacity),
    lowest: forecast.lowest,
    monthNet: forecast.months[0] ? forecast.months[0].net : 0,
    nextPayday: nextPay ? {
      date: nextPay.date,
      income: nextPay.income,
      payments: nextPay.payments.slice(0, 4).map(p => ({ label: p.label, amount: p.amount, partial: p.partial, overdue: !!p.overdue })),
      unpaidTotal: roundMoney(nextPay.unpaid.reduce((sum, u) => sum + u.amount, 0))
    } : null,
    upcoming: forecast.events
      .filter(e => !e.overdue)
      .slice(0, 5)
      .map(e => ({ date: e.date, label: e.label, amount: e.amount, estimated: !!e.estimated })),
    nextStatements: forecast.events
      .filter(e => e.kind === 'card_next')
      .slice(0, 3)
      .map(e => ({ card: e.target, dueDate: e.dueDate, amount: e.amount }))
  };
}

/**
 * Construye el resumen del semáforo financiero para el widget.
 *
 * @param {object} state - Estado financiero de Cosmos DB
 * @param {{ timeZone?: string, now?: Date }} [options]
 */
export function buildWidgetSummary(state = {}, options = {}) {
  const timeZone = options.timeZone || 'America/Bogota';
  const now = options.now instanceof Date && !isNaN(options.now) ? options.now : new Date();
  const { dateStr, monthStr, year, month, day } = getTodayParts(timeZone, now);
  const daysInMonth = getDaysInMonth(year, month);
  const daysLeftInMonth = Math.max(1, daysInMonth - day + 1);

  const balance = Number(state.balance) || 0;
  const fixedSalary = Number(state.fixedSalary) || 0;
  const transactions = Array.isArray(state.transactions) ? state.transactions : [];
  const cards = Array.isArray(state.cards) ? state.cards : [];
  const vehicleLoans = Array.isArray(state.vehicleLoans) ? state.vehicleLoans : [];
  const recurringBills = Array.isArray(state.recurringBills) ? state.recurringBills : [];

  const monthlyTransactions = transactions.filter(
    t => t && typeof t.date === 'string' && t.date.startsWith(monthStr)
  );

  let pendingObligations = 0;

  // 1. Obligaciones pendientes de tarjetas de crédito
  for (const card of cards) {
    if (!card || !card.name) continue;
    const deferredItems = Array.isArray(card.deferredPurchases) ? card.deferredPurchases : [];
    const cardPayments = monthlyTransactions.filter(t => t.type === 'card_payment' && isSameName(t.targetName, card.name));
    const totalPaidForCard = cardPayments.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
    const statementMinDue = Number(card.lastStatement?.minDue) || 0;

    if (deferredItems.length > 0) {
      let deferredDue = 0;
      for (const item of deferredItems) {
        const rem = item.remainingInstallments !== undefined && item.remainingInstallments !== null
          ? Number(item.remainingInstallments)
          : Number(item.installments);
        if (rem > 0) {
          deferredDue += calculateInstallmentPayment(item).total;
        }
      }
      const isDeferredPaid = cardPayments.some(t =>
        String(t.description || '').toLowerCase().includes('abono a diferidos')
      ) || (deferredDue > 0 && totalPaidForCard >= deferredDue * 0.95)
        || (statementMinDue > 0 && totalPaidForCard >= statementMinDue * 0.95);
      if (!isDeferredPaid && deferredDue > 0) {
        pendingObligations += deferredDue;
      }
    }

    const singleInstallmentTotal = monthlyTransactions
      .filter(t =>
        t.type === 'expense' &&
        isSameName(t.targetName, card.name) &&
        (!t.installments || Number(t.installments) <= 1)
      )
      .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);

    const cardBalance = Number(card.balance) || 0;
    const singleDue = singleInstallmentTotal > 0
      ? singleInstallmentTotal
      : (deferredItems.length === 0 && cardBalance >= 1 ? cardBalance : 0);

    if (singleDue >= 1) {
      const isSinglePaid =
        (statementMinDue > 0 && totalPaidForCard >= (Number(card.lastStatement?.totalDue) || statementMinDue) * 0.95) ||
        (deferredItems.length === 0 && totalPaidForCard >= singleDue * 0.95) ||
        cardPayments.some(t =>
          !String(t.description || '').toLowerCase().includes('abono a diferidos') &&
          (Number(t.amount) || 0) >= singleDue * 0.95
        );
      if (!isSinglePaid) {
        pendingObligations += singleDue;
      }
    }
  }

  // 2. Cuotas pendientes de créditos de vehículo
  for (const loan of vehicleLoans) {
    if (!loan || !loan.name) continue;
    const loanBalance = Number(loan.balance) || 0;
    const monthlyPayment = Number(loan.monthlyPayment) || 0;
    if (loanBalance <= 0 || monthlyPayment <= 0) continue;

    const isPaid = monthlyTransactions.some(t =>
      t.type === 'loan_payment' && isSameName(t.targetName, loan.name)
    );
    if (!isPaid) {
      pendingObligations += Math.min(loanBalance, monthlyPayment);
    }
  }

  // 3. Servicios recurrentes pendientes del mes
  for (const bill of recurringBills) {
    const billAmount = Number(bill?.amount) || 0;
    const keyword = String(bill?.keyword || bill?.name || '').toLowerCase();
    if (billAmount <= 0 || !keyword) continue;

    const isPaid = monthlyTransactions.some(t =>
      t.type === 'expense' && String(t.description || '').toLowerCase().includes(keyword)
    );
    if (!isPaid) {
      pendingObligations += billAmount;
    }
  }

  pendingObligations = roundMoney(pendingObligations);

  // Ingreso fijo aún esperado este mes
  const salaryReceived = fixedSalary > 0 && monthlyTransactions.some(t =>
    t.type === 'income' && (Number(t.amount) || 0) >= fixedSalary * 0.5
  );
  const pendingIncome = fixedSalary > 0 && !salaryReceived ? roundMoney(fixedSalary) : 0;

  const availableAfterObligations = roundMoney(balance - pendingObligations);
  const projectedNet = roundMoney(balance + pendingIncome - pendingObligations);
  const dailySafeSpend = Math.max(0, Math.floor(availableAfterObligations / daysLeftInMonth));

  const totalCardDebt = roundMoney(
    cards.reduce((sum, c) => sum + Math.max(0, Number(c?.balance) || 0), 0)
  );
  const totalLoanDebt = roundMoney(
    vehicleLoans.reduce((sum, v) => sum + Math.max(0, Number(v?.balance) || 0), 0)
  );

  // Próximos vencimientos de tarjetas con deuda
  const upcomingPayments = cards
    .filter(c => c && (Number(c.balance) || 0) >= 1)
    .map(c => {
      const timing = computeDaysUntilPaymentDay(c.paymentDay, year, month, day);
      return {
        name: c.name,
        paymentDay: timing.paymentDay,
        balance: roundMoney(Number(c.balance) || 0),
        daysUntil: timing.daysUntil
      };
    })
    .sort((a, b) => a.daysUntil - b.daysUntil)
    .slice(0, 2);

  // Pronóstico (extractos por fecha de corte, mora, nómina quincenal): lo mismo que la pestaña Pronóstico.
  const forecast = buildForecast(state, { referenceDate: parseLocalDate(dateStr) || now });
  const forecastSummary = summarizeForecast(forecast);

  // Monto real a pagar por tarjeta según el pronóstico (mínimo del extracto o estimado del próximo).
  for (const p of upcomingPayments) {
    const event = forecast.events.find(e => (e.kind === 'card' || e.kind === 'card_next') && isSameName(e.target, p.name));
    if (event) {
      p.amountDue = roundMoney(event.amount);
      p.dueDate = event.dueDate;
      p.overdue = !!event.overdue;
    }
  }

  // Diagnóstico del semáforo y consejo financiero
  let status = 'green';
  let label = 'BAJO CONTROL';
  let advice = '';

  if (forecast.overdueTotal > 0) {
    status = 'red';
    label = 'PAGOS VENCIDOS';
    const first = forecastSummary.nextPayday?.payments[0];
    advice = `Tienes ${formatCOP(forecast.overdueTotal)} vencidos.` +
      (first ? ` Con la nómina del ${shortDate(forecastSummary.nextPayday.date)} paga primero ${first.label}.` : ' No uses las tarjetas.');
  } else if (forecast.lowest.amount < 0) {
    status = 'red';
    label = 'NO ALCANZA';
    advice = `El ${shortDate(forecast.lowest.date)} te faltarían ${formatCOP(-forecast.lowest.amount)}. No uses las tarjetas este ciclo.`;
  } else if (balance <= 0 || availableAfterObligations < 0) {
    status = 'red';
    label = 'FRENO TOTAL';
    if (balance <= 0) {
      advice = `Saldo sin disponibilidad (${formatCOP(balance)}). Evita gastos extras hasta recibir ingresos y prioriza tus ${formatCOP(pendingObligations)} en cuotas.`;
    } else {
      const deficit = Math.abs(availableAfterObligations);
      advice = pendingIncome > 0
        ? `No gastes extras hoy: faltan ${formatCOP(deficit)} para cubrir cuotas antes de tu próximo ingreso.`
        : `Este mes no gastes extras: faltan ${formatCOP(deficit)} para cubrir tus obligaciones pendientes.`;
    }
  } else if (dailySafeSpend < 50000 || availableAfterObligations < Math.max(300000, pendingObligations * 0.15)) {
    status = 'yellow';
    label = 'MODO CUIDADO';
    advice = `Máx. ${formatCOP(dailySafeSpend)}/día libres hasta fin de mes. Evita diferir compras nuevas.`;
  } else {
    status = 'green';
    label = 'BAJO CONTROL';
    const topCard = [...cards]
      .filter(c => c && (Number(c.balance) || 0) > 0)
      .sort((a, b) => (Number(b.balance) || 0) - (Number(a.balance) || 0))[0];
    advice = topCard
      ? `Tienes ${formatCOP(dailySafeSpend)}/día libres. Considera abonar extra a ${topCard.name}.`
      : `Tienes ${formatCOP(dailySafeSpend)}/día libres. Buen margen para fortalecer tu ahorro.`;
  }

  return {
    date: dateStr,
    timeZone,
    status,
    label,
    advice,
    balance: roundMoney(balance),
    pendingObligations,
    pendingIncome,
    availableAfterObligations,
    projectedNet,
    daysLeftInMonth,
    dailySafeSpend,
    totalCardDebt,
    totalLoanDebt,
    upcomingPayments,
    forecast: forecastSummary,
    generatedAt: now.toISOString()
  };
}

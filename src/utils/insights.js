/**
 * Motor puro de análisis financiero para FinAI:
 * 1. Simulador Avalancha vs. Bola de Nieve (abonos extra a deudas)
 * 2. Presupuestos por categoría y alertas de umbral (80% / 100%)
 * 3. Detector de suscripciones y gastos hormiga
 * 4. Resumen de patrimonio e inversiones (cesantías, pensiones, fiducias)
 * 5. Resumen semanal inteligente para Telegram
 */
import {
  calculateInstallmentPayment,
  getLocalDateISO,
  normalizeText,
  parseLocalDate,
  resolveMonthlyRate
} from './financialMath.js';
import { summarizeHousingProject } from './commitments.js';

export const EXPENSE_CATEGORIES = [
  'Alimentación',
  'Salidas',
  'Transporte',
  'Entretenimiento',
  'Servicios',
  'Compras',
  'Salud',
  'Educación',
  'Otros'
];

export const INVESTMENT_TYPES = [
  { id: 'cesantias', label: 'Cesantías' },
  { id: 'pension_voluntaria', label: 'Pensión Voluntaria' },
  { id: 'fiducia', label: 'Fiducia / Fondo' },
  { id: 'cdt_ahorro', label: 'CDT / Ahorro' },
  { id: 'otro', label: 'Otra inversión' }
];

const KNOWN_SUBSCRIPTION_KEYWORDS = [
  'google play', 'google one', 'google ai', 'spotify', 'netflix', 'amazon prime',
  'prime video', 'disney', 'hbo', 'max', 'apple', 'icloud', 'youtube', 'claro',
  'movistar', 'tigo', 'etb', 'chatgpt', 'openai', 'claude', 'anthropic',
  'smart fit', 'bodytech', 'rappi prime', 'uber one', 'meli+', 'mercadolibre'
];

const DEFAULT_REVOLVING_EA = 28;
const MAX_SIM_MONTHS = 120;

function roundMoney(v) {
  return Math.round(Number(v) || 0);
}

/**
 * Extrae las deudas activas (compras diferidas, saldo rotativo de tarjetas y créditos de vehículo)
 * en un formato homogéneo para simular estrategias de abono extra.
 */
export function extractActiveDebts(cards = [], vehicleLoans = []) {
  const debts = [];

  for (const card of cards || []) {
    if (!card) continue;
    let deferredTotal = 0;

    for (const p of card.deferredPurchases || []) {
      const remaining = Number(p.remainingInstallments) || 0;
      const totalInst = Math.max(1, Number(p.installments) || 1);
      const amount = Number(p.amount) || 0;
      if (remaining <= 0 || amount <= 0) continue;

      const principalRemaining = (amount / totalInst) * remaining;
      deferredTotal += principalRemaining;
      const monthlyRate = resolveMonthlyRate(p.interestRate);
      const { total: minPayment } = calculateInstallmentPayment(p);

      debts.push({
        id: `card-${card.name}-def-${p.id || p.description}`,
        label: `${card.name} · ${p.description || 'Compra diferida'}`,
        source: card.name,
        kind: 'deferred',
        balance: Math.round(principalRemaining),
        monthlyRate,
        annualRateLabel: p.interestRate > 0 ? `${p.interestRate}%` : '0%',
        minPayment: Math.max(1, Math.round(minPayment || principalRemaining / remaining))
      });
    }

    const revolving = Math.round((Number(card.balance) || 0) - deferredTotal);
    if (revolving >= 1000) {
      const monthlyRate = resolveMonthlyRate(DEFAULT_REVOLVING_EA);
      debts.push({
        id: `card-${card.name}-rev`,
        label: `${card.name} · Saldo rotativo`,
        source: card.name,
        kind: 'revolving',
        balance: revolving,
        monthlyRate,
        annualRateLabel: `${DEFAULT_REVOLVING_EA}% EA est.`,
        minPayment: Math.min(revolving, Math.max(50000, Math.round(revolving * 0.08)))
      });
    }
  }

  for (const loan of vehicleLoans || []) {
    const balance = Math.round(Number(loan?.balance) || 0);
    if (balance < 1000) continue;
    const monthlyRate = resolveMonthlyRate(loan.interestRate || 16);
    const minPayment = Math.max(
      Math.round(Number(loan.monthlyPayment) || 0),
      Math.round(balance * monthlyRate) + 50000
    );
    debts.push({
      id: `loan-${loan.name}`,
      label: `Crédito: ${loan.name}`,
      source: loan.name,
      kind: 'loan',
      balance,
      monthlyRate,
      annualRateLabel: loan.interestRate > 0 ? `${loan.interestRate}%` : '16% EA est.',
      minPayment: Math.min(balance + Math.round(balance * monthlyRate), minPayment)
    });
  }

  return debts;
}

function runPayoffSimulation(initialDebts, extraPayment, mode, strategy) {
  const debts = initialDebts.map(d => ({ ...d }));
  const sortFn = strategy === 'avalanche'
    ? (a, b) => (b.monthlyRate - a.monthlyRate) || (b.balance - a.balance)
    : (a, b) => (a.balance - b.balance) || (b.monthlyRate - a.monthlyRate);

  const initialOrder = [...debts].sort(sortFn).map(d => ({
    id: d.id,
    label: d.label,
    balance: d.balance,
    annualRateLabel: d.annualRateLabel
  }));

  let totalInterest = 0;
  let months = 0;
  const firstMonthExtraAllocations = [];

  for (let m = 1; m <= MAX_SIM_MONTHS; m++) {
    const active = debts.filter(d => d.balance > 1);
    if (active.length === 0) break;
    months = m;

    // 1. Intereses y cuota mínima de cada deuda activa
    for (const d of active) {
      const interest = d.balance * d.monthlyRate;
      totalInterest += interest;
      const totalDue = d.balance + interest;
      const payment = Math.min(totalDue, Math.max(d.minPayment, interest + 1));
      d.balance = Math.max(0, totalDue - payment);
    }

    // 2. Aplicar abono extra según estrategia (único en mes 1, o mensual cada mes)
    let extraBudget = (mode === 'monthly' || m === 1) ? Math.max(0, Number(extraPayment) || 0) : 0;
    if (extraBudget > 0) {
      const ranked = debts.filter(d => d.balance > 1).sort(sortFn);
      for (const d of ranked) {
        if (extraBudget <= 0) break;
        const applied = Math.min(d.balance, extraBudget);
        d.balance = Math.max(0, d.balance - applied);
        extraBudget -= applied;
        if (m === 1 && applied > 0) {
          firstMonthExtraAllocations.push({ label: d.label, amount: Math.round(applied) });
        }
      }
    }
  }

  const remainingBalance = Math.round(debts.reduce((acc, d) => acc + d.balance, 0));
  return {
    months,
    totalInterest: Math.round(totalInterest),
    remainingBalance,
    order: initialOrder,
    firstMonthExtraAllocations
  };
}

/**
 * Compara estrategias Avalancha (mayor tasa) vs. Bola de Nieve (menor saldo)
 * para un abono extra único o mensual.
 */
export function simulateDebtPayoff({ cards = [], vehicleLoans = [], extraPayment = 0, mode = 'one_time' } = {}) {
  const debts = extractActiveDebts(cards, vehicleLoans);
  const totalDebt = debts.reduce((acc, d) => acc + d.balance, 0);

  if (debts.length === 0) {
    return {
      hasDebts: false,
      totalDebt: 0,
      debts: [],
      baseline: { months: 0, totalInterest: 0, remainingBalance: 0, order: [], firstMonthExtraAllocations: [] },
      avalanche: { months: 0, totalInterest: 0, interestSaved: 0, monthsSaved: 0, order: [], firstMonthExtraAllocations: [] },
      snowball: { months: 0, totalInterest: 0, interestSaved: 0, monthsSaved: 0, order: [], firstMonthExtraAllocations: [] },
      recommended: 'avalanche',
      bestAction: null
    };
  }

  const baseline = runPayoffSimulation(debts, 0, mode, 'avalanche');
  const av = runPayoffSimulation(debts, extraPayment, mode, 'avalanche');
  const sn = runPayoffSimulation(debts, extraPayment, mode, 'snowball');

  const avalanche = {
    ...av,
    interestSaved: Math.max(0, baseline.totalInterest - av.totalInterest),
    monthsSaved: Math.max(0, baseline.months - av.months)
  };
  const snowball = {
    ...sn,
    interestSaved: Math.max(0, baseline.totalInterest - sn.totalInterest),
    monthsSaved: Math.max(0, baseline.months - sn.months)
  };

  const recommended = avalanche.interestSaved >= snowball.interestSaved ? 'avalanche' : 'snowball';
  const best = recommended === 'avalanche' ? avalanche : snowball;
  const bestAction = best.firstMonthExtraAllocations[0] || null;

  return {
    hasDebts: true,
    totalDebt,
    debts,
    baseline,
    avalanche,
    snowball,
    recommended,
    bestAction
  };
}

/**
 * Evalúa el gasto del mes frente a los topes configurados por categoría.
 */
export function evaluateCategoryBudgets(transactions = [], categoryBudgets = {}, yearMonth = getLocalDateISO().slice(0, 7)) {
  const spentByCategory = {};
  for (const tx of transactions || []) {
    if (!tx || tx.type !== 'expense') continue;
    if (!tx.date || !tx.date.startsWith(yearMonth)) continue;
    const cat = tx.category || 'Otros';
    spentByCategory[cat] = (spentByCategory[cat] || 0) + (Number(tx.amount) || 0);
  }

  const rows = [];
  let totalLimit = 0;
  let totalSpentInBudgeted = 0;

  for (const [category, rawLimit] of Object.entries(categoryBudgets || {})) {
    const limit = roundMoney(rawLimit);
    if (limit <= 0) continue;
    const spent = roundMoney(spentByCategory[category] || 0);
    const percent = Math.round((spent / limit) * 100);
    const remaining = limit - spent;
    const status = percent >= 100 ? 'exceeded' : percent >= 80 ? 'warning' : 'ok';

    totalLimit += limit;
    totalSpentInBudgeted += spent;
    rows.push({ category, spent, limit, percent, remaining, status });
  }

  rows.sort((a, b) => b.percent - a.percent || b.spent - a.spent);

  return {
    yearMonth,
    rows,
    totalLimit,
    totalSpentInBudgeted,
    alerts: rows.filter(r => r.status !== 'ok')
  };
}

/**
 * Detecta categorías que cruzaron el umbral del 80% o 100% entre dos estados
 * (ideal para emitir alertas automáticas en Telegram tras sincronizar correos).
 */
export function detectBudgetAlerts(prevState, nextState, yearMonth = getLocalDateISO().slice(0, 7)) {
  const budgets = nextState?.categoryBudgets || prevState?.categoryBudgets || {};
  if (Object.keys(budgets).length === 0) return [];

  const before = evaluateCategoryBudgets(prevState?.transactions || [], budgets, yearMonth);
  const after = evaluateCategoryBudgets(nextState?.transactions || [], budgets, yearMonth);
  const prevByCat = new Map(before.rows.map(r => [r.category, r]));

  const rank = { ok: 0, warning: 1, exceeded: 2 };
  const triggered = [];

  for (const row of after.rows) {
    const prev = prevByCat.get(row.category);
    const prevRank = prev ? rank[prev.status] : 0;
    const nextRank = rank[row.status];
    if (nextRank > prevRank) {
      triggered.push(row);
    }
  }

  return triggered;
}

function normalizeMerchantKey(description = '') {
  return normalizeText(description)
    .replace(/\b\d{2,}\b/g, ' ')
    .replace(/\b(pago|compra|cuota|suscripcion|suscripción|mensual|factura|recibo|cop|usd)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 32);
}

/**
 * Detecta cobros recurrentes (suscripciones) en el historial y cuantifica los gastos hormiga del mes.
 */
export function detectSubscriptionsAndAntExpenses(
  transactions = [],
  { yearMonth = getLocalDateISO().slice(0, 7), antThreshold = 50000 } = {}
) {
  const groups = new Map();
  let monthTotalExpenses = 0;
  let antCount = 0;
  let antTotal = 0;
  const antMerchants = new Map();

  for (const tx of transactions || []) {
    if (!tx || tx.type !== 'expense') continue;
    const amount = Number(tx.amount) || 0;
    if (amount <= 0) continue;

    // 1. Gastos hormiga del mes seleccionado
    if (tx.date && tx.date.startsWith(yearMonth)) {
      monthTotalExpenses += amount;
      if (amount <= antThreshold) {
        antCount += 1;
        antTotal += amount;
        const label = (tx.description || 'Sin descripción').trim();
        const prev = antMerchants.get(label) || { name: label, count: 0, total: 0 };
        prev.count += 1;
        prev.total += amount;
        antMerchants.set(label, prev);
      }
    }

    // 2. Agrupación para detección de suscripciones
    const key = normalizeMerchantKey(tx.description || '');
    if (!key) continue;
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        displayName: (tx.description || key).trim(),
        category: tx.category || 'Otros',
        entries: []
      });
    }
    groups.get(key).entries.push({
      date: tx.date || '',
      month: (tx.date || '').slice(0, 7),
      amount
    });
  }

  const subscriptions = [];
  for (const group of groups.values()) {
    const distinctMonths = new Set(group.entries.map(e => e.month).filter(Boolean));
    const isKnownSub = KNOWN_SUBSCRIPTION_KEYWORDS.some(kw => group.key.includes(kw));

    if (distinctMonths.size < 2 && !isKnownSub) continue;

    const sorted = [...group.entries].sort((a, b) => a.date.localeCompare(b.date));
    const amounts = sorted.map(e => e.amount);
    const avgAmount = amounts.reduce((a, b) => a + b, 0) / amounts.length;

    // Para comercios no conocidos, exigir consistencia de monto (±25%) para no confundir supermercados
    if (!isKnownSub) {
      const consistent = amounts.every(a => Math.abs(a - avgAmount) <= avgAmount * 0.25);
      if (!consistent) continue;
    }

    const latest = sorted[sorted.length - 1];
    const previous = sorted.length >= 2 ? sorted[sorted.length - 2] : null;
    const priceDelta = previous ? Math.round(latest.amount - previous.amount) : 0;

    subscriptions.push({
      name: group.displayName,
      category: group.category,
      avgAmount: Math.round(avgAmount),
      lastAmount: Math.round(latest.amount),
      annualCost: Math.round(avgAmount * 12),
      monthsDetected: distinctMonths.size,
      lastDate: latest.date,
      priceDelta
    });
  }

  subscriptions.sort((a, b) => b.annualCost - a.annualCost);

  const totalMonthlySubscriptions = subscriptions.reduce((acc, s) => acc + s.avgAmount, 0);
  const totalAnnualSubscriptions = subscriptions.reduce((acc, s) => acc + s.annualCost, 0);

  const topAntMerchants = Array.from(antMerchants.values())
    .sort((a, b) => b.total - a.total)
    .slice(0, 5)
    .map(m => ({ ...m, total: Math.round(m.total) }));

  return {
    subscriptions,
    totalMonthlySubscriptions,
    totalAnnualSubscriptions,
    antExpenses: {
      threshold: antThreshold,
      count: antCount,
      total: Math.round(antTotal),
      monthTotalExpenses: Math.round(monthTotalExpenses),
      shareOfMonthPercent: monthTotalExpenses > 0 ? Math.round((antTotal / monthTotalExpenses) * 100) : 0,
      topMerchants: topAntMerchants
    }
  };
}

/**
 * Resume las inversiones/activos (cesantías, pensiones voluntarias, fiducias, CDTs).
 */
export function summarizeInvestments(investments = []) {
  const byType = {};
  let total = 0;

  for (const inv of investments || []) {
    const val = Math.max(0, Number(inv?.balance) || 0);
    const type = inv?.type || 'otro';
    total += val;
    byType[type] = (byType[type] || 0) + val;
  }

  return {
    total: Math.round(total),
    count: (investments || []).length,
    byType
  };
}

/**
 * Calcula el Patrimonio Neto Real integrando liquidez, inversiones, cuota inicial acumulada,
 * cuentas por cobrar/pagar con amigos y pasivos (tarjetas + créditos de vehículo).
 */
export function calculateRealNetWorth(state = {}) {
  const cash = Number(state.balance) || 0;
  const investmentsTotal = summarizeInvestments(state.investments || []).total;
  const housingPaid = (state.housingProjects || []).reduce((acc, p) => {
    return acc + (summarizeHousingProject(p).paid || 0);
  }, 0);
  const cardsDebt = (state.cards || []).reduce((acc, c) => acc + (Number(c?.balance) || 0), 0);
  const vehicleDebt = (state.vehicleLoans || []).reduce((acc, v) => acc + (Number(v?.balance) || 0), 0);
  const friendsToReceive = (state.friends || [])
    .filter(f => f?.type === 'por_cobrar')
    .reduce((acc, f) => acc + (Number(f.balance) || 0), 0);
  const friendsToPay = (state.friends || [])
    .filter(f => f?.type === 'por_pagar')
    .reduce((acc, f) => acc + (Number(f.balance) || 0), 0);

  const totalAssets = Math.round(cash + investmentsTotal + housingPaid + friendsToReceive);
  const totalLiabilities = Math.round(cardsDebt + vehicleDebt + friendsToPay);

  return {
    cash: Math.round(cash),
    investmentsTotal,
    housingPaid: Math.round(housingPaid),
    friendsNet: Math.round(friendsToReceive - friendsToPay),
    totalAssets,
    totalLiabilities,
    realNetWorth: totalAssets - totalLiabilities
  };
}

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatCOP(value) {
  return new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    maximumFractionDigits: 0
  }).format(Math.round(Number(value) || 0));
}

function daysBetweenISO(fromISO, toISO) {
  const a = parseLocalDate(fromISO);
  const b = parseLocalDate(toISO);
  if (!a || !b) return null;
  return Math.round((b.getTime() - a.getTime()) / (24 * 60 * 60 * 1000));
}

function nextOccurrenceWithinDays(dayOfMonth, refDate, windowDays) {
  const day = Math.min(28, Math.max(1, Number(dayOfMonth) || 1));
  const y = refDate.getFullYear();
  const m = refDate.getMonth();
  let candidate = new Date(y, m, day);
  const todayMidnight = new Date(y, m, refDate.getDate());
  if (candidate < todayMidnight) {
    candidate = new Date(y, m + 1, day);
  }
  const diff = Math.round((candidate.getTime() - todayMidnight.getTime()) / (24 * 60 * 60 * 1000));
  return diff >= 0 && diff <= windowDays ? { daysUntil: diff, date: getLocalDateISO(candidate) } : null;
}

/**
 * Construye el reporte semanal HTML para enviar por Telegram (ideal para domingos).
 */
export function buildWeeklyTelegramSummary(state = {}, referenceDate = new Date()) {
  const todayISO = getLocalDateISO(referenceDate);
  const yearMonth = todayISO.slice(0, 7);

  let thisWeekTotal = 0;
  let prevWeekTotal = 0;
  const thisWeekExpenses = [];

  for (const tx of state.transactions || []) {
    if (!tx || tx.type !== 'expense' || !tx.date) continue;
    const diff = daysBetweenISO(tx.date, todayISO);
    if (diff === null || diff < 0) continue;
    if (diff < 7) {
      thisWeekTotal += Number(tx.amount) || 0;
      thisWeekExpenses.push(tx);
    } else if (diff < 14) {
      prevWeekTotal += Number(tx.amount) || 0;
    }
  }

  thisWeekExpenses.sort((a, b) => (Number(b.amount) || 0) - (Number(a.amount) || 0));
  const top3 = thisWeekExpenses.slice(0, 3);

  let deltaText = '';
  if (prevWeekTotal > 0) {
    const pct = Math.round(((thisWeekTotal - prevWeekTotal) / prevWeekTotal) * 100);
    const arrow = pct > 0 ? '📈' : pct < 0 ? '📉' : '➡️';
    deltaText = ` (${arrow} ${pct > 0 ? '+' : ''}${pct}% vs. semana pasada)`;
  }

  // Próximos vencimientos en los siguientes 7 días
  const upcoming = [];
  for (const card of state.cards || []) {
    if (!card || (Number(card.balance) || 0) <= 0) continue;
    const hit = nextOccurrenceWithinDays(card.paymentDay || 30, referenceDate, 7);
    if (hit) {
      upcoming.push({ label: `Pago ${card.name}`, date: hit.date, amount: 0 });
    }
  }
  for (const loan of state.vehicleLoans || []) {
    if (!loan || (Number(loan.balance) || 0) <= 0) continue;
    const hit = nextOccurrenceWithinDays(loan.paymentDay || 15, referenceDate, 7);
    if (hit) {
      upcoming.push({ label: `Cuota ${loan.name}`, date: hit.date, amount: Number(loan.monthlyPayment) || 0 });
    }
  }
  for (const project of state.housingProjects || []) {
    const summary = summarizeHousingProject(project);
    if (summary.pending <= 0) continue;
    const hit = nextOccurrenceWithinDays(project.paymentDay || 5, referenceDate, 7);
    if (hit) {
      upcoming.push({ label: `Cuota ${project.name}`, date: hit.date, amount: Math.min(summary.monthlyInstallment, summary.pending) });
    }
  }
  for (const annual of state.annualPayments || []) {
    if (!annual?.dueDate) continue;
    const diff = daysBetweenISO(todayISO, annual.dueDate);
    if (diff !== null && diff >= 0 && diff <= 14) {
      upcoming.push({ label: annual.name, date: annual.dueDate, amount: Number(annual.amount) || 0 });
    }
  }

  // Días hasta la próxima quincena (15 o 30)
  const payDays = state.forecastSettings?.payDays?.length ? state.forecastSettings.payDays : [15, 30];
  let daysToNextPay = 15;
  for (const pd of payDays) {
    const hit = nextOccurrenceWithinDays(pd, referenceDate, 31);
    if (hit && hit.daysUntil > 0 && hit.daysUntil < daysToNextPay) {
      daysToNextPay = hit.daysUntil;
    }
  }
  const upcomingKnownCost = upcoming.reduce((acc, u) => acc + (u.amount || 0), 0);
  const freeCash = Math.max(0, (Number(state.balance) || 0) - upcomingKnownCost);
  const dailyAllowance = Math.round(freeCash / Math.max(1, daysToNextPay));

  // Alertas de presupuesto
  const budgets = evaluateCategoryBudgets(state.transactions || [], state.categoryBudgets || {}, yearMonth);

  const lines = [
    `📊 <b>FinAI — Resumen semanal (${escapeHtml(todayISO)})</b>`,
    ``,
    `💸 <b>Gastado últimos 7 días:</b> ${escapeHtml(formatCOP(thisWeekTotal))}${deltaText}`,
    `💰 <b>Saldo actual:</b> ${escapeHtml(formatCOP(state.balance || 0))}`,
    `🗓️ <b>Cupo diario estimado (${daysToNextPay}d a quincena):</b> ${escapeHtml(formatCOP(dailyAllowance))}/día`
  ];

  if (top3.length > 0) {
    lines.push(``, `🔝 <b>Mayores gastos de la semana:</b>`);
    for (const tx of top3) {
      lines.push(`• ${escapeHtml(formatCOP(tx.amount))} — ${escapeHtml(tx.description)} <i>(${escapeHtml(tx.category || 'Otros')})</i>`);
    }
  }

  if (upcoming.length > 0) {
    lines.push(``, `⏰ <b>Próximos pagos (7 días):</b>`);
    for (const item of upcoming) {
      const amt = item.amount > 0 ? ` — ${escapeHtml(formatCOP(item.amount))}` : '';
      lines.push(`• ${escapeHtml(item.label)}${amt} (${escapeHtml(item.date)})`);
    }
  }

  if (budgets.alerts.length > 0) {
    lines.push(``, `⚠️ <b>Presupuestos en alerta (${escapeHtml(yearMonth)}):</b>`);
    for (const alert of budgets.alerts) {
      const icon = alert.status === 'exceeded' ? '🔴' : '🟡';
      lines.push(`${icon} ${escapeHtml(alert.category)}: ${alert.percent}% (${escapeHtml(formatCOP(alert.spent))} / ${escapeHtml(formatCOP(alert.limit))})`);
    }
  }

  return lines.join('\n');
}

/**
 * Construye la notificación diaria de las 8:00 AM para la PWA (y respaldo Telegram):
 * cuánto puedes gastar hoy, cuánto gastaste ayer y si vas mejorando o empeorando.
 */
export function buildDailyBriefNotification(state = {}, referenceDate = new Date()) {
  const todayISO = getLocalDateISO(referenceDate);
  const yearMonth = todayISO.slice(0, 7);
  const yesterdayDate = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate() - 1);
  const yesterdayISO = getLocalDateISO(yesterdayDate);

  let yesterdaySpent = 0;
  let last7Total = 0;
  let prev7Total = 0;

  for (const tx of state.transactions || []) {
    if (!tx || tx.type !== 'expense' || !tx.date) continue;
    const amt = Number(tx.amount) || 0;
    if (tx.date === yesterdayISO) yesterdaySpent += amt;
    const diff = daysBetweenISO(tx.date, todayISO);
    if (diff === null || diff < 0) continue;
    if (diff >= 1 && diff <= 7) last7Total += amt;
    else if (diff >= 8 && diff <= 14) prev7Total += amt;
  }

  const payDays = state.forecastSettings?.payDays?.length ? state.forecastSettings.payDays : [15, 30];
  let daysToNextPay = 15;
  for (const pd of payDays) {
    const hit = nextOccurrenceWithinDays(pd, referenceDate, 31);
    if (hit && hit.daysUntil > 0 && hit.daysUntil < daysToNextPay) {
      daysToNextPay = hit.daysUntil;
    }
  }

  // Obligaciones fijas conocidas antes de la próxima quincena
  let upcomingFixed = 0;
  for (const loan of state.vehicleLoans || []) {
    if (!loan || (Number(loan.balance) || 0) <= 0) continue;
    if (nextOccurrenceWithinDays(loan.paymentDay || 15, referenceDate, daysToNextPay)) {
      upcomingFixed += Number(loan.monthlyPayment) || 0;
    }
  }
  for (const project of state.housingProjects || []) {
    const summary = summarizeHousingProject(project);
    if (summary.pending <= 0) continue;
    if (nextOccurrenceWithinDays(project.paymentDay || 5, referenceDate, daysToNextPay)) {
      upcomingFixed += Math.min(summary.monthlyInstallment, summary.pending);
    }
  }
  for (const annual of state.annualPayments || []) {
    if (!annual?.dueDate) continue;
    const diff = daysBetweenISO(todayISO, annual.dueDate);
    if (diff !== null && diff >= 0 && diff <= daysToNextPay) {
      upcomingFixed += Number(annual.amount) || 0;
    }
  }

  const freeCash = (Number(state.balance) || 0) - upcomingFixed;
  const dailyAllowance = freeCash > 0 ? Math.round(freeCash / Math.max(1, daysToNextPay)) : 0;

  let trend = 'stable';
  let deltaPct = 0;
  let trendPhrase = 'Ritmo de gasto estable esta semana.';
  if (prev7Total > 0) {
    deltaPct = Math.round(((last7Total - prev7Total) / prev7Total) * 100);
    if (deltaPct <= -10) {
      trend = 'improving';
      trendPhrase = `Vas mejorando (${deltaPct}% menos gasto que la semana pasada).`;
    } else if (deltaPct >= 10) {
      trend = 'worsening';
      trendPhrase = `Ojo, vas subiendo el gasto (+${deltaPct}% vs. semana pasada).`;
    }
  } else if (last7Total === 0) {
    trend = 'improving';
    trendPhrase = 'Llevas la semana sin gastos registrados.';
  }

  const budgets = evaluateCategoryBudgets(state.transactions || [], state.categoryBudgets || {}, yearMonth);
  const topAlert = budgets.alerts[0]
    ? ` Alerta: ${budgets.alerts[0].category} va en ${budgets.alerts[0].percent}%.`
    : '';

  const title = dailyAllowance > 0
    ? `Hoy puedes gastar hasta ${formatCOP(dailyAllowance)}`
    : 'Día ajustado: evita gastos hoy';

  const yesterdayPart = yesterdaySpent > 0
    ? `Ayer gastaste ${formatCOP(yesterdaySpent)}.`
    : 'Ayer no registraste gastos.';

  const body = `${trendPhrase} ${yesterdayPart} Quedan ${daysToNextPay}d para quincena.${topAlert}`;

  return {
    title,
    body,
    dailyAllowance,
    yesterdaySpent: Math.round(yesterdaySpent),
    daysToNextPay,
    trend,
    deltaPct
  };
}

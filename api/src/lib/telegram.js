/**
 * Bot de Telegram del lado del servidor (webhook): registra movimientos aunque la app web esté cerrada.
 * La lógica recibe sus dependencias por parámetro para poder probarla sin red.
 */
import { applyTransaction } from '../shared/transactionEngine.js';
import { parseLocalDate } from '../shared/financialMath.js';
import { summarizeHousingProject, summarizeAnnualPayments, findByName } from '../shared/commitments.js';
import { buildForecast } from '../shared/forecast.js';

export const MAX_SAVE_ATTEMPTS = 3;
export const GEMINI_TIMEOUT_MS = 25000;

export function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function formatCOP(value) {
  return new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    maximumFractionDigits: 0
  }).format(value || 0);
}

/**
 * Fecha de hoy ('YYYY-MM-DD') en la zona horaria del hogar, aunque el servidor corra en UTC.
 */
export function todayInTimeZone(timeZone, now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(now);
}

export function sendTelegramMessage(token, chatId, text, fetchImpl = fetch) {
  return fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML' })
  }).then(res => res.ok, () => false);
}

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise(resolve => { timer = setTimeout(() => resolve(null), ms); })
  ]).finally(() => clearTimeout(timer));
}

/**
 * Interpreta el texto con Gemini (si hay clave) con tiempo límite, o con el parser local.
 */
export function createParser({ geminiApiKey, parseTransactionTextGemini, parseTransactionTextLocal, timeoutMs = GEMINI_TIMEOUT_MS }) {
  return async (text, state) => {
    if (geminiApiKey) {
      const result = await withTimeout(
        parseTransactionTextGemini(text, geminiApiKey, state).catch(() => null),
        timeoutMs
      );
      if (result) return result;
    }
    return parseTransactionTextLocal(text, state);
  };
}

const HELP_TEXT =
  `👋 <b>Soy Aura, tu copiloto de FinAI.</b>\n\n` +
  `Escríbeme tus movimientos en texto libre y los registro al instante, aunque la app esté cerrada:\n` +
  `• "Gasté 15000 en un almuerzo"\n` +
  `• "Ingreso de 800000 por mi trabajo"\n` +
  `• "Compré zapatos por 120000 con la Visa a 3 cuotas"\n` +
  `• "Le presté 30000 a Juan"\n` +
  `• "Pagué la cuota del apartamento, 1.5 millones"\n` +
  `• "Abono de cesantías a la cuota inicial, 6 millones"\n` +
  `• "Pagué el SOAT, 950 mil"\n\n` +
  `Comandos:\n` +
  `/saldo — saldo, tarjetas, cuota inicial y próximos pagos anuales\n` +
  `/pronostico — qué pagar con la próxima nómina y cuánto puedes gastar con tarjetas\n` +
  `/ayuda — este mensaje`;

const FAILED_PARSE_TEXT =
  `❌ No logré registrar el movimiento.\n\n` +
  `Intenta escribirlo de nuevo con montos y conceptos claros, por ejemplo:\n` +
  `• "gasto 12000 en bus"\n` +
  `• "le presté 40000 a Juan"`;

const REJECTION_TEXT = {
  no_housing_project: 'Aún no tienes un proyecto de vivienda creado. Créalo en la app, pestaña «Casa y Anuales».',
  unknown_target: 'No encontré la tarjeta, crédito o proyecto que mencionas. Revisa el nombre o créalo primero en la app.',
  missing_target: 'Me falta saber a qué tarjeta, crédito o persona corresponde.',
  invalid_amount: 'No entendí el monto.',
  invalid_type: 'No entendí qué tipo de movimiento es.'
};

function housingLine(project, referenceDate) {
  const s = summarizeHousingProject(project, referenceDate);
  return `🏠 <b>${escapeHtml(project.name)}:</b> ${s.progress.toFixed(1)}% de la cuota inicial · ` +
    `faltan ${escapeHtml(formatCOP(s.pending))}`;
}

function annualLine(item) {
  const when = item.daysUntilDue < 0
    ? `vencido hace ${-item.daysUntilDue} días`
    : item.daysUntilDue === 0 ? 'vence hoy' : `vence en ${item.daysUntilDue} días`;
  return `• ${escapeHtml(item.name)}: ${escapeHtml(formatCOP(item.amount))} (${when})`;
}

function buildBalanceText(state, referenceDate = new Date()) {
  const cards = (state?.cards || []).filter(c => (Number(c.balance) || 0) > 0);
  const cardLines = cards.map(c => `• ${escapeHtml(c.name)}: ${escapeHtml(formatCOP(c.balance))}`);
  const housing = (state?.housingProjects || []).map(p => housingLine(p, referenceDate));
  const annual = summarizeAnnualPayments(state?.annualPayments || [], referenceDate);
  const annualDue = [...annual.overdue, ...annual.upcoming].map(annualLine);
  return (
    `💰 <b>Saldo disponible:</b> ${escapeHtml(formatCOP(state?.balance))}` +
    (cardLines.length ? `\n\n💳 <b>Deuda en tarjetas:</b>\n${cardLines.join('\n')}` : '') +
    (housing.length ? `\n\n${housing.join('\n')}` : '') +
    (annualDue.length ? `\n\n📅 <b>Pagos anuales cercanos:</b>\n${annualDue.join('\n')}` : '')
  );
}

/** Línea extra tras registrar un abono a la vivienda o un pago anual. */
function buildFollowUp(transaction, state, referenceDate) {
  if (transaction.type === 'housing_payment') {
    const idx = findByName(state.housingProjects || [], transaction.targetName);
    return idx === -1 ? '' : `\n\n${housingLine(state.housingProjects[idx], referenceDate)}`;
  }
  if (transaction.annualPaymentId) {
    const item = (state.annualPayments || []).find(p => p.id === transaction.annualPaymentId);
    return item?.dueDate ? `\n\n📅 Próximo vencimiento de ${escapeHtml(item.name)}: ${escapeHtml(item.dueDate)}` : '';
  }
  return '';
}

/**
 * Procesa una actualización de Telegram.
 *
 * @param {object} update - Update de Telegram
 * @param {object} deps
 * @param {object} deps.config - getConfig()
 * @param {{ load(): Promise<{found:boolean,state:object|null,etag:string|null}>, save(state, etag): Promise<object> }} deps.store
 * @param {(chatId: string, text: string) => Promise<boolean>} deps.reply
 * @param {(text: string, state: object) => Promise<object>} deps.parse
 * @param {() => Date} [deps.now]
 * @returns {Promise<{ action: string, [k: string]: any }>}
 */
export function buildForecastText(state, referenceDate = new Date()) {
  const forecast = buildForecast(state || {}, { referenceDate });
  const nextPay = forecast.plan.find(w => w.income > 0);
  const lines = [`📈 <b>Pronóstico</b> (hasta ${escapeHtml(forecast.horizonEnd)})`];
  if (forecast.overdueTotal > 0) lines.push(`⚠️ Vencido hoy: <b>${escapeHtml(formatCOP(forecast.overdueTotal))}</b>`);
  if (nextPay) {
    lines.push('', `💵 <b>Con la nómina del ${escapeHtml(nextPay.date)}</b> (${escapeHtml(formatCOP(nextPay.income))}):`);
    nextPay.payments.forEach(p => lines.push(`• ${escapeHtml(p.label)}: ${escapeHtml(formatCOP(p.amount))}${p.partial ? ' (abono)' : ''}`));
    if (nextPay.unpaid.length) lines.push(`Queda pendiente: ${escapeHtml(formatCOP(nextPay.unpaid.reduce((s, u) => s + u.amount, 0)))}`);
  }
  const nextCards = forecast.events.filter(e => e.kind === 'card_next' && !e.overdue).slice(0, 4);
  if (nextCards.length) {
    lines.push('', '💳 <b>Próximos extractos (estimado):</b>');
    nextCards.forEach(e => lines.push(`• ${escapeHtml(e.target)}: ${escapeHtml(formatCOP(e.amount))} el ${escapeHtml(e.dueDate)}`));
  }
  lines.push('', `🛒 Puedes gastar con tarjetas este ciclo: <b>${escapeHtml(formatCOP(forecast.spendingCapacity))}</b>`);
  if (forecast.recommendations.length) {
    lines.push('', '💡 ' + escapeHtml(forecast.recommendations[0].text));
  }
  return lines.join('\n');
}

export async function handleTelegramUpdate(update, deps) {
  const { config, store, reply, parse, now = () => new Date() } = deps;
  const message = update?.message;
  if (!message?.chat || typeof message.text !== 'string' || !message.text.trim()) {
    return { action: 'ignored' };
  }

  const chatId = String(message.chat.id);
  const text = message.text.trim();

  if (!config.allowedChatIds.has(chatId)) {
    await reply(chatId,
      `🔒 Este chat no está autorizado para registrar movimientos en FinAI.\n` +
      `Si es tuyo, agrega este ID a TELEGRAM_ALLOWED_CHAT_IDS: <code>${escapeHtml(chatId)}</code>`);
    return { action: 'unauthorized', chatId };
  }

  const command = text.split(/\s+/)[0].toLowerCase().replace(/@.*$/, '');
  if (['/start', '/ayuda', '/help'].includes(command)) {
    await reply(chatId, HELP_TEXT);
    return { action: 'help' };
  }

  if (command === '/saldo') {
    const loaded = await store.load();
    const todayDate = parseLocalDate(todayInTimeZone(config.timeZone, now())) || now();
    await reply(chatId, loaded.found ? buildBalanceText(loaded.state, todayDate) : 'Aún no hay datos guardados en FinAI.');
    return { action: 'balance' };
  }

  if (['/pronostico', '/pronóstico', '/plan'].includes(command)) {
    const loaded = await store.load();
    const todayDate = parseLocalDate(todayInTimeZone(config.timeZone, now())) || now();
    await reply(chatId, loaded.found
      ? buildForecastText(loaded.state, todayDate)
      : 'Aún no hay datos guardados en FinAI.');
    return { action: 'forecast' };
  }

  const today = todayInTimeZone(config.timeZone, now());
  let parsed = null;

  for (let attempt = 1; attempt <= MAX_SAVE_ATTEMPTS; attempt++) {
    const loaded = await store.load();
    const state = loaded.state || { balance: 0, transactions: [], cards: [], vehicleLoans: [], friends: [] };

    // Telegram reintenta el webhook si no recibe respuesta a tiempo: no registrar dos veces.
    if ((state.transactions || []).some(t => t && t.sourceTelegramUpdateId === update.update_id)) {
      return { action: 'duplicate' };
    }

    if (!parsed) {
      parsed = await parse(text, state);
      if (!parsed || !parsed.success) {
        await reply(chatId, parsed?.replyMessage ? `❌ ${escapeHtml(parsed.replyMessage)}` : FAILED_PARSE_TEXT);
        return { action: 'parse_failed' };
      }
    }

    const result = applyTransaction(
      state,
      {
        type: parsed.type,
        amount: parsed.amount,
        category: parsed.category || 'Otros',
        description: parsed.description || 'Movimiento registrado por Telegram',
        date: today,
        targetName: parsed.targetName || '',
        installments: parsed.installments || 1,
        interestRate: parsed.interestRate || 0,
        ...(parsed.annualPaymentName ? { annualPaymentName: parsed.annualPaymentName } : {}),
        ...(parsed.fundingSource === 'external' ? { fundingSource: 'external' } : {}),
        source: 'telegram',
        sourceTelegramUpdateId: update.update_id,
        registeredBy: String(message.from?.first_name || message.from?.username || '')
      },
      { referenceDate: parseLocalDate(today) || now() }
    );

    if (!result.ok) {
      await reply(chatId, `❌ No pude registrar el movimiento: ${escapeHtml(REJECTION_TEXT[result.reason] || result.reason)}`);
      return { action: 'rejected', reason: result.reason };
    }

    const saved = await store.save(result.state, loaded.etag);
    if (saved.success) {
      const confirmation = parsed.replyMessage ? escapeHtml(parsed.replyMessage) : '✅ Movimiento registrado.';
      const referenceDate = parseLocalDate(today) || now();
      await reply(chatId,
        `🤖 <b>Aura AI:</b>\n\n${confirmation}\n\n` +
        `💰 <b>Saldo disponible:</b> ${escapeHtml(formatCOP(result.state.balance))}` +
        buildFollowUp(result.transaction, result.state, referenceDate));
      return { action: 'registered', transactionId: result.transaction.id, attempts: attempt };
    }
    if (!saved.conflict) {
      throw new Error(saved.error || 'Error guardando en Cosmos DB');
    }
  }

  await reply(chatId, '⚠️ Hubo cambios simultáneos y no pude guardar. Intenta enviarlo de nuevo.');
  return { action: 'conflict' };
}

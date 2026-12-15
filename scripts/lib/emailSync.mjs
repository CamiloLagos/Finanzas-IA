/**
 * Lógica pura de la sincronización de correos (sin I/O), separada del CLI para poder probarla.
 */
import { randomUUID } from 'node:crypto';
import { getLocalDateISO, isDuplicateTransaction, parseColombianAmount, parseLocalDate } from '../../src/utils/financialMath.js';
import { applyTransaction, findCardIndex, findLoanIndex } from '../../src/utils/transactionEngine.js';

export const ALLOWED_TYPES = new Set(['expense', 'income', 'card_payment', 'loan_payment']);
export const MAX_INSTALLMENTS = 72;
export const TELEGRAM_MAX_LENGTH = 4096;

const TYPES_REQUIRING_TARGET = new Set(['card_payment', 'loan_payment']);
const MAX_INVOICE_ITEMS = 30;
const MAX_ITEM_NAME_LEN = 100;

function isBlank(value) {
  return value === undefined || value === null || value === '';
}

/**
 * Normaliza el detalle opcional de productos de una factura/pedido.
 * Devuelve undefined si no hay ítems válidos para no inflar transacciones simples.
 */
export function sanitizeInvoiceItems(rawItems) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) return undefined;
  const clean = [];
  for (const entry of rawItems) {
    if (clean.length >= MAX_INVOICE_ITEMS) break;
    if (typeof entry === 'string') {
      const name = entry.trim().slice(0, MAX_ITEM_NAME_LEN);
      if (name) clean.push({ name, qty: 1, price: 0 });
      continue;
    }
    if (!entry || typeof entry !== 'object') continue;
    const name = typeof entry.name === 'string' ? entry.name.trim().replace(/\s+/g, ' ').slice(0, MAX_ITEM_NAME_LEN) : '';
    if (!name) continue;
    const rawQty = Number(entry.qty);
    const qty = Number.isFinite(rawQty) && rawQty > 0 ? Math.round(rawQty * 100) / 100 : 1;
    const parsedPrice = isBlank(entry.price) ? 0 : parseColombianAmount(entry.price);
    const price = Number.isFinite(parsedPrice) && parsedPrice >= 0 ? Math.round(parsedPrice) : 0;
    clean.push({ name, qty, price });
  }
  return clean.length > 0 ? clean : undefined;
}

/**
 * Valida y normaliza un candidato leído del JSON de correos.
 * @returns {{ ok: true, tx: object } | { ok: false, reason: string }}
 */
export function validateCandidate(candidate) {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    return { ok: false, reason: 'invalid_payload' };
  }
  if (!ALLOWED_TYPES.has(candidate.type)) {
    return { ok: false, reason: 'invalid_type' };
  }

  const amount = parseColombianAmount(candidate.amount);
  if (Number.isNaN(amount)) {
    return { ok: false, reason: 'invalid_amount' };
  }

  const sourceEmailId = typeof candidate.sourceEmailId === 'string' ? candidate.sourceEmailId.trim() : '';
  if (!sourceEmailId) {
    return { ok: false, reason: 'missing_source_email_id' };
  }

  if (!isBlank(candidate.date) && !parseLocalDate(candidate.date)) {
    return { ok: false, reason: 'invalid_date' };
  }

  let installments = 1;
  if (!isBlank(candidate.installments)) {
    installments = Number(candidate.installments);
    if (!Number.isInteger(installments) || installments < 1 || installments > MAX_INSTALLMENTS) {
      return { ok: false, reason: 'invalid_installments' };
    }
  }

  let remainingInstallments;
  if (!isBlank(candidate.remainingInstallments)) {
    remainingInstallments = Number(candidate.remainingInstallments);
    if (!Number.isInteger(remainingInstallments) || remainingInstallments < 0 || remainingInstallments > installments) {
      return { ok: false, reason: 'invalid_remaining_installments' };
    }
  }

  const targetName = typeof candidate.targetName === 'string' ? candidate.targetName.trim() : '';
  if (TYPES_REQUIRING_TARGET.has(candidate.type) && !targetName) {
    return { ok: false, reason: 'missing_target' };
  }

  // El id que traiga el JSON se ignora: siempre se genera uno nuevo para evitar colisiones.
  const { id: _ignoredId, items: rawItems, ...rest } = candidate;
  const items = sanitizeInvoiceItems(rawItems);
  return {
    ok: true,
    tx: {
      ...rest,
      type: candidate.type,
      amount,
      sourceEmailId,
      date: isBlank(candidate.date) ? undefined : String(candidate.date).split('T')[0],
      targetName,
      installments,
      remainingInstallments,
      interestRate: parseFloat(candidate.interestRate) || 0,
      ...(items ? { items } : {})
    }
  };
}

function summarizeSkip(candidate, reason, extra = {}) {
  return {
    sourceEmailId: candidate?.sourceEmailId,
    description: candidate?.description,
    amount: candidate?.amount,
    reason,
    ...extra
  };
}

/**
 * Evalúa los candidatos y los aplica sobre el estado (sin mutarlo).
 *
 * @param {object} state - Estado financiero cargado de Cosmos DB
 * @param {Array<object>} candidates
 * @param {object} [options]
 * @param {string} [options.syncRunId] - Identificador de esta corrida (permite deshacerla en bloque)
 * @param {Date} [options.referenceDate]
 * @param {() => string} [options.generateId]
 * @returns {{ state: object, added: Array<object>, skipped: Array<object> }}
 */
export function applyBatch(state, candidates, options = {}) {
  const {
    syncRunId = `email-${new Date().toISOString()}`,
    referenceDate = new Date(),
    generateId = randomUUID
  } = options;

  let current = state;
  const seenEmailIds = new Set((state.transactions || []).map(t => t && t.sourceEmailId).filter(Boolean));
  const added = [];
  const skipped = [];

  for (const candidate of candidates) {
    const validation = validateCandidate(candidate);
    if (!validation.ok) {
      skipped.push(summarizeSkip(candidate, validation.reason));
      continue;
    }
    const tx = { ...validation.tx, date: validation.tx.date || getLocalDateISO(referenceDate) };

    if ((tx.type === 'expense' || tx.type === 'card_payment') && tx.targetName) {
      const matchedIdx = findCardIndex(current.cards, tx.targetName);
      if (matchedIdx !== -1) {
        tx.targetName = current.cards[matchedIdx].name;
      }
    } else if (tx.type === 'loan_payment' && tx.targetName) {
      const matchedLoanIdx = findLoanIndex(current.vehicleLoans, tx.targetName);
      if (matchedLoanIdx !== -1) {
        tx.targetName = current.vehicleLoans[matchedLoanIdx].name;
      }
    }

    if (seenEmailIds.has(tx.sourceEmailId)) {
      skipped.push(summarizeSkip(tx, 'skipped_email_id'));
      continue;
    }

    if (isDuplicateTransaction(tx, current.transactions, current.cards)) {
      skipped.push(summarizeSkip(tx, 'skipped_duplicate'));
      continue;
    }

    const result = applyTransaction(
      current,
      { ...tx, source: 'email', syncRunId },
      {
        createMissingTarget: false,
        referenceDate,
        generateId,
        defaultDescription: 'Movimiento detectado por correo'
      }
    );

    if (!result.ok) {
      skipped.push(summarizeSkip(tx, result.reason, result.reason === 'unknown_target' ? { targetName: tx.targetName } : {}));
      continue;
    }

    current = result.state;
    seenEmailIds.add(tx.sourceEmailId);
    const saved = result.transaction;
    added.push({
      id: saved.id,
      sourceEmailId: saved.sourceEmailId,
      type: saved.type,
      amount: saved.amount,
      description: saved.description,
      date: saved.date,
      targetName: saved.targetName
    });
  }

  return { state: current, added, skipped };
}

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
 * Construye el resumen (HTML de Telegram) de los movimientos agregados, respetando el límite de 4096 caracteres.
 */
export function buildTelegramSummary(added, newBalance, skippedCount = 0, budgetAlerts = []) {
  const header =
    `📩 <b>FinAI — Sincronización diaria de correos</b>\n` +
    `Se registraron <b>${added.length}</b> movimiento(s) nuevo(s):\n\n`;
  const alertsBlock = Array.isArray(budgetAlerts) && budgetAlerts.length > 0
    ? `\n\n⚠️ <b>Alertas de presupuesto:</b>\n` + budgetAlerts.map(a => {
        const icon = a.status === 'exceeded' ? '🔴' : '🟡';
        return `${icon} ${escapeHtml(a.category)}: ${a.percent}% (${escapeHtml(formatCOP(a.spent))} / ${escapeHtml(formatCOP(a.limit))})`;
      }).join('\n')
    : '';
  const footer =
    alertsBlock +
    (skippedCount > 0 ? `\n\n⏭️ Omitidos: ${skippedCount}` : '') +
    `\n\n💰 <b>Saldo disponible:</b> ${escapeHtml(formatCOP(newBalance))}`;

  const lines = added.map(tx => {
    const sign = tx.type === 'income' ? '+' : '-';
    const cardTag = tx.targetName ? ` <i>(${escapeHtml(tx.targetName)})</i>` : '';
    return `• ${sign}${escapeHtml(formatCOP(tx.amount))} — ${escapeHtml(tx.description)}${cardTag} (${escapeHtml(tx.date)})`;
  });

  const budget = TELEGRAM_MAX_LENGTH - header.length - footer.length - 40;
  const kept = [];
  let used = 0;
  for (const line of lines) {
    if (used + line.length + 1 > budget) break;
    kept.push(line);
    used += line.length + 1;
  }
  const omitted = lines.length - kept.length;
  const body = kept.join('\n') + (omitted > 0 ? `\n… y ${omitted} más` : '');

  return header + body + footer;
}

export function buildTelegramFailure(errorMessage) {
  const detail = String(errorMessage || 'Error desconocido').slice(0, 3000);
  return (
    `⚠️ <b>FinAI — Falló la sincronización de correos</b>\n\n` +
    `<code>${escapeHtml(detail)}</code>\n\n` +
    `No se guardó ningún movimiento.`
  );
}

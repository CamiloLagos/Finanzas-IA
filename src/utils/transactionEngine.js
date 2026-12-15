/**
 * Motor contable compartido entre la app web (src/App.jsx) y los scripts de Node
 * (scripts/sync-email-transactions.mjs).
 *
 * Todas las funciones son puras: reciben un estado financiero y devuelven uno nuevo,
 * sin mutar la entrada. Así la app y el script aplican exactamente la misma lógica.
 *
 * Estado esperado: { balance, transactions, cards, vehicleLoans, friends, housingProjects, annualPayments }
 */

import {
  adjustTransactionAccountingDate,
  calculateRemainingInstallments,
  getLocalDateISO,
  isDescriptionSimilar,
  normalizeText,
  parseColombianAmount
} from './financialMath.js';
import { ANNUAL_PAYMENT_PRESETS, findByName, nextDueDate } from './commitments.js';

export const TRANSACTION_TYPES = Object.freeze([
  'expense',
  'income',
  'card_payment',
  'loan_payment',
  'friend_lend',
  'friend_borrow',
  'friend_payback',
  'friend_receive_payback',
  'housing_payment'
]);

export const DEFAULT_NEW_CARD = Object.freeze({
  limit: 3000000,
  cutoffDay: 15,
  paymentDay: 30
});

const PAYMENT_TYPES = new Set(['card_payment', 'loan_payment', 'friend_payback', 'friend_receive_payback']);

/**
 * Compara nombres de tarjetas, créditos o amigos ignorando mayúsculas, tildes y símbolos.
 */
export function isSameName(a, b) {
  const na = normalizeText(a || '');
  return na !== '' && na === normalizeText(b || '');
}

/**
 * Normaliza un valor de últimos 4 dígitos; solo devuelve 4 dígitos exactos o ''.
 */
export function normalizeLast4(value) {
  const digits = String(value || '').replace(/\D/g, '');
  return digits.length === 4 ? digits : '';
}

/**
 * Extrae los últimos 4 dígitos desde cadenas como "*9351", "9351",
 * "T.Cred *9351" o "Bancolombia •••• 9351". Retorna la última coincidencia o ''.
 */
export function extractLast4FromTarget(target) {
  const str = String(target || '');
  const regex = /(?:^|[\s*•\-xX#])(\d{4})(?=$|\s|[,.;)])/g;
  let match;
  let last = '';
  while ((match = regex.exec(str)) !== null) {
    last = match[1];
  }
  return last;
}

/**
 * Busca una tarjeta por nombre exacto normalizado o por coincidencia única de últimos 4 dígitos.
 * Si más de una tarjeta comparte el mismo last4, retorna -1 por ambigüedad.
 */
export function findCardIndex(cards = [], targetName) {
  if (!targetName || !Array.isArray(cards) || cards.length === 0) return -1;

  const byName = cards.findIndex(c => c && isSameName(c.name, targetName));
  if (byName !== -1) return byName;

  const last4 = extractLast4FromTarget(targetName);
  if (!last4) return -1;

  const matches = [];
  cards.forEach((c, idx) => {
    if (c && normalizeLast4(c.last4) === last4) {
      matches.push(idx);
    }
  });

  return matches.length === 1 ? matches[0] : -1;
}

/**
 * Busca un crédito de vehículo por coincidencia exacta, o por subcadena inequívoca
 * (p. ej. "Banco de Occidente" → "Crédito Vehículo Banco de Occidente").
 */
export function findLoanIndex(vehicleLoans = [], targetName = '') {
  if (!Array.isArray(vehicleLoans) || vehicleLoans.length === 0) return -1;
  const exact = vehicleLoans.findIndex(item => item && isSameName(item.name, targetName));
  if (exact !== -1) return exact;

  const targetNorm = normalizeText(targetName);
  if (!targetNorm || targetNorm.length < 4) return -1;

  const partialMatches = [];
  vehicleLoans.forEach((item, idx) => {
    const itemNorm = normalizeText(item?.name || '');
    if (itemNorm && (itemNorm.includes(targetNorm) || targetNorm.includes(itemNorm))) {
      partialMatches.push(idx);
    }
  });
  return partialMatches.length === 1 ? partialMatches[0] : -1;
}

function roundMoney(value) {
  return Math.round(value * 100) / 100;
}

function defaultIdGenerator() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function normalizeState(state = {}) {
  return {
    ...state,
    balance: Number(state.balance) || 0,
    transactions: state.transactions || [],
    cards: state.cards || [],
    vehicleLoans: state.vehicleLoans || [],
    friends: state.friends || [],
    housingProjects: state.housingProjects || [],
    annualPayments: state.annualPayments || []
  };
}

/**
 * Resuelve el proyecto de vivienda de un pago: por nombre o, si solo hay uno, ese.
 */
function resolveHousingIndex(housingProjects, targetName) {
  const byName = findByName(housingProjects, targetName);
  if (byName !== -1) return byName;
  return housingProjects.length === 1 ? 0 : -1;
}

function normalizeWords(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function hasWholePhrase(haystack, phrase) {
  const norm = normalizeWords(phrase);
  if (!norm || norm.length < 3) return false;
  const escaped = norm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|\\s)${escaped}(\\s|$)`).test(haystack);
}

/**
 * Resuelve el pago anual (SOAT, predial...) al que corresponde un gasto:
 * primero por id o nombre explícito, y si no viene, por coincidencia inequívoca
 * en la descripción (p. ej. "Seguros Mundial SOAT" → pago anual "SOAT").
 */
function resolveAnnualIndex(annualPayments, tx) {
  if (tx.annualPaymentId) {
    const byId = annualPayments.findIndex(p => p && p.id === tx.annualPaymentId);
    if (byId !== -1) return byId;
  }
  if (tx.annualPaymentName) {
    return findByName(annualPayments, tx.annualPaymentName);
  }
  const descNorm = normalizeWords(tx.description || '');
  if (!descNorm || !Array.isArray(annualPayments) || annualPayments.length === 0) return -1;

  const matches = [];
  annualPayments.forEach((item, idx) => {
    if (!item?.name) return;
    if (hasWholePhrase(descNorm, item.name)) {
      matches.push(idx);
      return;
    }
    const preset = ANNUAL_PAYMENT_PRESETS.find(pr =>
      normalizeText(pr.name) === normalizeText(item.name)
    );
    if (preset && preset.keywords.some(kw => hasWholePhrase(descNorm, kw))) {
      matches.push(idx);
    }
  });

  return matches.length === 1 ? matches[0] : -1;
}

/**
 * Resuelve las cuotas restantes: usa el valor explícito si es un entero válido
 * (acotado a [0, installments]); si no, lo calcula desde la fecha ORIGINAL de compra.
 */
export function resolveRemainingInstallments(tx, installments, originalDate, referenceDate) {
  const explicit = tx.remainingInstallments;
  if (explicit !== undefined && explicit !== null && explicit !== '') {
    const parsed = Number(explicit);
    if (Number.isInteger(parsed) && parsed >= 0) {
      return Math.min(parsed, installments);
    }
  }
  return calculateRemainingInstallments(originalDate, installments, referenceDate);
}

/**
 * Aplica una transacción al estado financiero.
 *
 * @param {object} state - { balance, transactions, cards, vehicleLoans, friends }
 * @param {object} rawTx - Transacción a registrar
 * @param {object} [options]
 * @param {boolean} [options.createMissingTarget=true] - Si es false, una tarjeta/crédito/amigo
 *   inexistente se rechaza con reason 'unknown_target' en vez de crearse o ignorarse.
 * @param {Date} [options.referenceDate=new Date()] - "Hoy" para calcular cuotas restantes.
 * @param {() => string} [options.generateId] - Generador de ids (si tx.id no viene).
 * @param {string} [options.defaultDescription='Transacción registrada']
 * @returns {{ ok: true, state: object, transaction: object } | { ok: false, reason: string, state: object }}
 */
export function applyTransaction(state, rawTx, options = {}) {
  const {
    createMissingTarget = true,
    referenceDate = new Date(),
    generateId = defaultIdGenerator,
    defaultDescription = 'Transacción registrada'
  } = options;

  const current = normalizeState(state);
  const tx = rawTx || {};

  if (!TRANSACTION_TYPES.includes(tx.type)) {
    return { ok: false, reason: 'invalid_type', state: current };
  }

  const amount = parseColombianAmount(tx.amount);
  if (Number.isNaN(amount)) {
    return { ok: false, reason: 'invalid_amount', state: current };
  }

  const installments = Math.max(1, parseInt(tx.installments, 10) || 1);
  const interestRate = parseFloat(tx.interestRate) || 0;
  const targetName = String(tx.targetName || '').trim();
  const originalDate = tx.originalDate || tx.date || getLocalDateISO(referenceDate);
  const txId = tx.id || generateId();

  if (!createMissingTarget && tx.type !== 'expense' && tx.type !== 'income' && tx.type !== 'housing_payment' && !targetName) {
    return { ok: false, reason: 'missing_target', state: current };
  }

  let { balance, cards, vehicleLoans, friends, housingProjects, annualPayments } = current;
  let resolvedTargetName = targetName;
  let finalDate = originalDate;
  const extra = {};

  const matchedCardIndex = (tx.type === 'expense' || tx.type === 'card_payment') && targetName
    ? findCardIndex(cards, targetName)
    : -1;
  if (matchedCardIndex !== -1) {
    resolvedTargetName = cards[matchedCardIndex].name;
  }

  if (tx.type === 'expense') {
    finalDate = adjustTransactionAccountingDate(
      originalDate,
      resolvedTargetName ? 'card' : 'cash',
      resolvedTargetName,
      cards
    );
  }

  switch (tx.type) {
    case 'expense': {
      if (!resolvedTargetName) {
        balance -= amount;
        break;
      }

      const cardIndex = matchedCardIndex;
      if (cardIndex === -1 && !createMissingTarget) {
        return { ok: false, reason: 'unknown_target', state: current };
      }

      let debtToAdd = amount;
      let deferredEntry = null;
      if (installments > 1) {
        const remaining = resolveRemainingInstallments(tx, installments, originalDate, referenceDate);
        extra.remainingInstallments = remaining;
        if (remaining > 0) {
          deferredEntry = {
            id: txId,
            description: tx.description,
            amount,
            installments,
            remainingInstallments: remaining,
            interestRate,
            date: finalDate
          };
          debtToAdd = (amount / installments) * remaining;
        } else {
          debtToAdd = 0;
        }
      }

      if (cardIndex === -1) {
        cards = [
          ...cards,
          {
            name: resolvedTargetName,
            ...DEFAULT_NEW_CARD,
            balance: debtToAdd,
            deferredPurchases: deferredEntry ? [deferredEntry] : []
          }
        ];
      } else {
        cards = cards.map((c, i) => i !== cardIndex ? c : {
          ...c,
          balance: (Number(c.balance) || 0) + debtToAdd,
          deferredPurchases: deferredEntry
            ? [...(c.deferredPurchases || []), deferredEntry]
            : (c.deferredPurchases || [])
        });
      }
      break;
    }

    case 'income':
      balance += amount;
      break;

    case 'card_payment':
    case 'loan_payment':
    case 'friend_payback':
    case 'friend_receive_payback': {
      const listKey = tx.type === 'card_payment' ? 'cards'
        : tx.type === 'loan_payment' ? 'vehicleLoans'
        : 'friends';
      const list = listKey === 'cards' ? cards : listKey === 'vehicleLoans' ? vehicleLoans : friends;
      const index = listKey === 'cards'
        ? matchedCardIndex
        : listKey === 'vehicleLoans'
        ? findLoanIndex(vehicleLoans, resolvedTargetName)
        : list.findIndex(item => isSameName(item.name, resolvedTargetName));

      if (index === -1 && !createMissingTarget) {
        return { ok: false, reason: 'unknown_target', state: current };
      }

      if (index !== -1 && listKey === 'vehicleLoans') {
        resolvedTargetName = list[index].name;
      }

      // El dinero sale (o entra) completo de la cuenta; la deuda solo se reduce hasta 0.
      // Se guarda cuánto se redujo realmente (principalAmount) para poder revertir con exactitud.
      balance += tx.type === 'friend_receive_payback' ? amount : -amount;

      let reduced = 0;
      if (index !== -1) {
        const requested = tx.principalAmount !== undefined && tx.principalAmount !== null
          ? Number(tx.principalAmount) || 0
          : amount;
        const currentDebt = Number(list[index].balance) || 0;
        reduced = Math.min(requested, Math.max(0, currentDebt));
        const updated = list.map((item, i) => i !== index ? item : {
          ...item,
          balance: roundMoney(Math.max(0, currentDebt - reduced))
        });
        if (listKey === 'cards') cards = updated;
        else if (listKey === 'vehicleLoans') vehicleLoans = updated;
        else friends = updated;
      }
      extra.principalAmount = reduced;
      break;
    }

    case 'housing_payment': {
      // Abono a la cuota inicial del proyecto de vivienda. Si se paga con cesantías, subsidio u
      // otro dinero que no está en la cuenta (fundingSource 'external'), no toca el saldo.
      const index = resolveHousingIndex(housingProjects, targetName);
      if (index === -1) {
        return { ok: false, reason: housingProjects.length === 0 ? 'no_housing_project' : 'unknown_target', state: current };
      }
      resolvedTargetName = housingProjects[index].name;
      const external = tx.fundingSource === 'external';
      extra.fundingSource = external ? 'external' : 'balance';
      if (!external) balance -= amount;
      housingProjects = housingProjects.map((p, i) => i !== index ? p : {
        ...p,
        paidAmount: roundMoney((Number(p.paidAmount) || 0) + amount)
      });
      break;
    }

    case 'friend_lend':
    case 'friend_borrow': {
      const debtType = tx.type === 'friend_lend' ? 'por_cobrar' : 'por_pagar';
      balance += tx.type === 'friend_lend' ? -amount : amount;
      const exists = friends.some(f => isSameName(f.name, targetName));
      friends = exists
        ? friends.map(f => isSameName(f.name, targetName)
          ? { ...f, type: debtType, balance: (Number(f.balance) || 0) + amount }
          : f)
        : [...friends, { name: targetName, type: debtType, balance: amount }];
      break;
    }
  }

  // Gasto de un pago anual (SOAT, predial...): marca la fecha de pago y corre el vencimiento
  // al siguiente ciclo, guardando los valores previos para poder revertir.
  let annualCategory = null;
  if (tx.type === 'expense') {
    const annualIndex = resolveAnnualIndex(annualPayments, tx);
    if (annualIndex !== -1) {
      const item = annualPayments[annualIndex];
      extra.annualPaymentId = item.id;
      extra.previousDueDate = item.dueDate || '';
      extra.previousLastPaidDate = item.lastPaidDate || '';
      annualCategory = item.category || null;
      annualPayments = annualPayments.map((p, i) => i !== annualIndex ? p : {
        ...p,
        lastPaidDate: originalDate,
        dueDate: nextDueDate(p.dueDate, originalDate, p.frequencyMonths)
      });
    }
  }
  const defaultCategory = tx.type === 'income' ? 'Ingresos' : tx.type === 'housing_payment' ? 'Vivienda' : 'Otros';
  const transaction = {
    ...tx,
    ...extra,
    id: txId,
    type: tx.type,
    amount,
    category: (tx.category && !(annualCategory && tx.category === 'Otros')) ? tx.category : (annualCategory || defaultCategory),
    description: tx.description || defaultDescription,
    originalDate,
    date: finalDate,
    targetName: resolvedTargetName,
    installments,
    interestRate
  };
  if (!PAYMENT_TYPES.has(tx.type)) {
    delete transaction.principalAmount;
  }
  delete transaction.annualPaymentName;

  return {
    ok: true,
    transaction,
    state: {
      ...current,
      balance: roundMoney(balance),
      cards,
      vehicleLoans,
      friends,
      housingProjects,
      annualPayments,
      transactions: [transaction, ...current.transactions]
    }
  };
}

/**
 * Revierte (elimina) una transacción y deshace su efecto en saldos, tarjetas, créditos y amigos.
 *
 * @param {object} state
 * @param {string|number} id
 * @returns {{ ok: true, state: object, transaction: object } | { ok: false, reason: string, state: object }}
 */
export function revertTransaction(state, id) {
  const current = normalizeState(state);
  const tx = current.transactions.find(t => t && t.id === id);
  if (!tx) return { ok: false, reason: 'not_found', state: current };

  const amount = Number(tx.amount) || 0;
  const target = tx.targetName || '';
  const principal = tx.principalAmount !== undefined && tx.principalAmount !== null
    ? Number(tx.principalAmount) || 0
    : amount;
  let { balance, cards, vehicleLoans, friends, housingProjects, annualPayments } = current;

  const adjustDebt = (list, delta, clampAtZero = false) => list.map(item => {
    if (!isSameName(item.name, target)) return item;
    const next = (Number(item.balance) || 0) + delta;
    return { ...item, balance: roundMoney(clampAtZero ? Math.max(0, next) : next) };
  });

  switch (tx.type) {
    case 'expense': {
      if (!target) {
        balance += amount;
        break;
      }
      cards = cards.map(c => {
        if (!isSameName(c.name, target)) return c;
        const deferredItem = (c.deferredPurchases || []).find(
          d => d.id === id || (tx.deferredPurchaseId && d.id === tx.deferredPurchaseId)
        );
        const remaining = deferredItem
          ? (deferredItem.remainingInstallments !== undefined ? deferredItem.remainingInstallments : deferredItem.installments)
          : 0;
        const amountToDeduct = deferredItem
          ? (deferredItem.amount / deferredItem.installments) * remaining
          : (tx.installments > 1 ? 0 : amount);
        const remainingDeferred = (c.deferredPurchases || []).filter(
          d => d.id !== id && (!tx.deferredPurchaseId || d.id !== tx.deferredPurchaseId)
        );
        const rawBalance = (Number(c.balance) || 0) - amountToDeduct;
        const newBalance = (remainingDeferred.length === 0 && rawBalance < 1) || Math.abs(rawBalance) < 0.01
          ? 0
          : Math.max(0, roundMoney(rawBalance));
        return { ...c, balance: newBalance, deferredPurchases: remainingDeferred };
      });
      break;
    }
    case 'income':
      balance -= amount;
      break;
    case 'card_payment':
      balance += amount;
      cards = adjustDebt(cards, principal);
      break;
    case 'loan_payment':
      balance += amount;
      vehicleLoans = adjustDebt(vehicleLoans, principal);
      break;
    case 'friend_lend':
      balance += amount;
      friends = adjustDebt(friends, -amount, true);
      break;
    case 'friend_borrow':
      balance -= amount;
      friends = adjustDebt(friends, -amount, true);
      break;
    case 'friend_payback':
      balance += amount;
      friends = adjustDebt(friends, principal);
      break;
    case 'friend_receive_payback':
      balance -= amount;
      friends = adjustDebt(friends, principal);
      break;
    case 'housing_payment': {
      if (tx.fundingSource !== 'external') balance += amount;
      const index = findByName(housingProjects, target);
      if (index !== -1) {
        housingProjects = housingProjects.map((p, i) => i !== index ? p : {
          ...p,
          paidAmount: roundMoney(Math.max(0, (Number(p.paidAmount) || 0) - amount))
        });
      }
      break;
    }
  }

  if (tx.type === 'expense' && tx.annualPaymentId) {
    annualPayments = annualPayments.map(p => p.id !== tx.annualPaymentId ? p : {
      ...p,
      dueDate: tx.previousDueDate !== undefined ? tx.previousDueDate : p.dueDate,
      lastPaidDate: tx.previousLastPaidDate !== undefined ? tx.previousLastPaidDate : p.lastPaidDate
    });
  }

  return {
    ok: true,
    transaction: tx,
    state: {
      ...current,
      balance: roundMoney(balance),
      cards,
      vehicleLoans,
      friends,
      housingProjects,
      annualPayments,
      transactions: current.transactions.filter(t => t.id !== id)
    }
  };
}

/**
 * Actualiza metadatos editables de una transacción existente (descripción, categoría, fecha)
 * sin alterar saldos ni cuotas.
 */
export function updateTransaction(state, id, patch = {}) {
  const current = normalizeState(state);
  const index = current.transactions.findIndex(t => t && t.id === id);
  if (index === -1) return { ok: false, reason: 'not_found', state: current };

  const existing = current.transactions[index];
  const next = { ...existing };

  if (typeof patch.description === 'string' && patch.description.trim()) {
    next.description = patch.description.trim().slice(0, 140);
  }
  if (typeof patch.category === 'string' && patch.category.trim()) {
    next.category = patch.category.trim();
  }
  if (typeof patch.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(patch.date.trim())) {
    next.date = patch.date.trim();
  }

  const transactions = current.transactions.map((t, i) => (i === index ? next : t));
  return {
    ok: true,
    transaction: next,
    state: {
      ...current,
      transactions
    }
  };
}

/**
 * Integra en el estado local las transacciones que solo existen en la nube
 * (p. ej. agregadas por la sincronización de correos mientras la app estaba abierta),
 * aplicando su efecto contable y no solo agregándolas a la lista.
 *
 * @param {object} localState
 * @param {Array<object>} remoteTransactions
 * @param {object} [options] - Se pasan a applyTransaction
 * @returns {{ state: object, mergedCount: number }}
 */
export function mergeRemoteTransactions(localState, remoteTransactions = [], options = {}) {
  let state = normalizeState(localState);
  const localIds = new Set(state.transactions.map(t => t && t.id));
  // Las transacciones se guardan de la más reciente a la más antigua: se reaplican en orden cronológico.
  const remoteOnly = remoteTransactions.filter(t => t && t.id && !localIds.has(t.id)).reverse();

  let mergedCount = 0;
  for (const tx of remoteOnly) {
    const result = applyTransaction(state, tx, options);
    if (result.ok) {
      state = result.state;
      mergedCount++;
    }
  }
  return { state, mergedCount };
}

function mergeDeferredPurchaseList(existingList = [], incomingList = [], generateId = defaultIdGenerator) {
  const next = existingList.map(item => ({ ...item }));

  for (const dp of incomingList || []) {
    const dpAmount = parseColombianAmount(dp?.amount);
    const dpInstallments = parseInt(dp?.installments, 10) || 1;
    if (Number.isNaN(dpAmount) || dpAmount <= 0 || dpInstallments < 2) continue;

    const rawRemaining = dp.remainingInstallments !== undefined && dp.remainingInstallments !== null
      ? parseInt(dp.remainingInstallments, 10)
      : dpInstallments;
    const safeRemaining = Number.isInteger(rawRemaining)
      ? Math.max(0, Math.min(rawRemaining, dpInstallments))
      : dpInstallments;
    if (safeRemaining <= 0) continue;

    const matchIdx = next.findIndex(existing => {
      const exAmount = Number(existing.amount) || 0;
      const exInstallments = parseInt(existing.installments, 10) || 1;
      return isDescriptionSimilar(existing.description, dp.description) &&
        Math.abs(exAmount - dpAmount) <= 5 &&
        exInstallments === dpInstallments;
    });

    if (matchIdx !== -1) {
      next[matchIdx] = {
        ...next[matchIdx],
        remainingInstallments: safeRemaining,
        interestRate: dp.interestRate !== undefined ? (parseFloat(dp.interestRate) || 0) : (next[matchIdx].interestRate || 0),
        date: dp.date || next[matchIdx].date
      };
    } else {
      next.push({
        id: dp.id || generateId(),
        description: dp.description || 'Compra diferida',
        amount: dpAmount,
        installments: dpInstallments,
        remainingInstallments: safeRemaining,
        interestRate: parseFloat(dp.interestRate) || 0,
        date: dp.date || getLocalDateISO()
      });
    }
  }

  return next;
}

/**
 * Crea o actualiza una tarjeta de crédito en la lista, emparejando por nombre o por last4,
 * y fusionando sus compras diferidas sin duplicarlas.
 */
export function upsertCardInList(cards = [], incomingCard = {}, options = {}) {
  const generateId = options.generateId || defaultIdGenerator;
  const name = String(incomingCard.name || '').trim();
  const cleanLast4 = normalizeLast4(incomingCard.last4);
  if (!name && !cleanLast4) {
    throw new Error('La tarjeta debe tener nombre o últimos 4 dígitos.');
  }

  let matchIdx = name ? findCardIndex(cards, name) : -1;
  if (matchIdx === -1 && cleanLast4) {
    matchIdx = findCardIndex(cards, cleanLast4);
  }

  const incomingLimit = Number(incomingCard.limit);
  const incomingBalance = Number(incomingCard.balance);
  const incomingCutoff = parseInt(incomingCard.cutoffDay, 10);
  const incomingPayment = parseInt(incomingCard.paymentDay, 10);

  if (matchIdx !== -1) {
    const existing = cards[matchIdx];
    const mergedDeferred = mergeDeferredPurchaseList(
      existing.deferredPurchases || [],
      incomingCard.deferredPurchases || [],
      generateId
    );
    const updatedCard = {
      ...existing,
      last4: cleanLast4 || normalizeLast4(existing.last4) || '',
      limit: Number.isFinite(incomingLimit) && incomingLimit > 0 ? incomingLimit : existing.limit,
      balance: Number.isFinite(incomingBalance) && incomingBalance >= 0 ? roundMoney(incomingBalance) : existing.balance,
      cutoffDay: Number.isInteger(incomingCutoff) && incomingCutoff >= 1 && incomingCutoff <= 31 ? incomingCutoff : existing.cutoffDay,
      paymentDay: Number.isInteger(incomingPayment) && incomingPayment >= 1 && incomingPayment <= 31 ? incomingPayment : existing.paymentDay,
      deferredPurchases: mergedDeferred
    };
    const nextCards = cards.map((c, idx) => (idx === matchIdx ? updatedCard : c));
    return { cards: nextCards, action: 'updated', card: updatedCard };
  }

  const createdCard = {
    name: name || `Tarjeta *${cleanLast4}`,
    last4: cleanLast4,
    limit: Number.isFinite(incomingLimit) && incomingLimit > 0 ? incomingLimit : DEFAULT_NEW_CARD.limit,
    balance: Number.isFinite(incomingBalance) && incomingBalance >= 0 ? roundMoney(incomingBalance) : 0,
    cutoffDay: Number.isInteger(incomingCutoff) && incomingCutoff >= 1 && incomingCutoff <= 31 ? incomingCutoff : DEFAULT_NEW_CARD.cutoffDay,
    paymentDay: Number.isInteger(incomingPayment) && incomingPayment >= 1 && incomingPayment <= 31 ? incomingPayment : DEFAULT_NEW_CARD.paymentDay,
    deferredPurchases: mergeDeferredPurchaseList([], incomingCard.deferredPurchases || [], generateId)
  };
  return { cards: [...cards, createdCard], action: 'created', card: createdCard };
}

/**
 * Crea o actualiza un crédito de vehículo/bancario en la lista emparejando por nombre.
 */
export function upsertVehicleLoanInList(vehicleLoans = [], incomingLoan = {}) {
  const name = String(incomingLoan.name || '').trim();
  if (!name) {
    throw new Error('El crédito debe tener un nombre.');
  }

  const matchIdx = vehicleLoans.findIndex(v => isSameName(v?.name, name));
  const totalAmount = Number(incomingLoan.totalAmount);
  const balance = Number(incomingLoan.balance);
  const monthlyPayment = Number(incomingLoan.monthlyPayment);
  const interestRate = Number(incomingLoan.interestRate);

  if (matchIdx !== -1) {
    const existing = vehicleLoans[matchIdx];
    const updatedLoan = {
      ...existing,
      totalAmount: Number.isFinite(totalAmount) && totalAmount >= 0 ? roundMoney(totalAmount) : existing.totalAmount,
      balance: Number.isFinite(balance) && balance >= 0 ? roundMoney(balance) : existing.balance,
      monthlyPayment: Number.isFinite(monthlyPayment) && monthlyPayment >= 0 ? roundMoney(monthlyPayment) : existing.monthlyPayment,
      interestRate: Number.isFinite(interestRate) && interestRate >= 0 ? interestRate : (existing.interestRate || 0)
    };
    const nextLoans = vehicleLoans.map((v, idx) => (idx === matchIdx ? updatedLoan : v));
    return { vehicleLoans: nextLoans, action: 'updated', loan: updatedLoan };
  }

  const createdLoan = {
    name,
    totalAmount: Number.isFinite(totalAmount) && totalAmount >= 0 ? roundMoney(totalAmount) : 0,
    balance: Number.isFinite(balance) && balance >= 0 ? roundMoney(balance) : 0,
    monthlyPayment: Number.isFinite(monthlyPayment) && monthlyPayment >= 0 ? roundMoney(monthlyPayment) : 0,
    interestRate: Number.isFinite(interestRate) && interestRate >= 0 ? interestRate : 0
  };
  return { vehicleLoans: [...vehicleLoans, createdLoan], action: 'created', loan: createdLoan };
}

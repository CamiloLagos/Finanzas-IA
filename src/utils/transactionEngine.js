/**
 * Motor contable compartido entre la app web (src/App.jsx) y los scripts de Node
 * (scripts/sync-email-transactions.mjs).
 *
 * Todas las funciones son puras: reciben un estado financiero y devuelven uno nuevo,
 * sin mutar la entrada. Así la app y el script aplican exactamente la misma lógica.
 *
 * Estado esperado: { balance, transactions, cards, vehicleLoans, friends }
 */

import {
  adjustTransactionAccountingDate,
  calculateRemainingInstallments,
  getLocalDateISO,
  normalizeText,
  parseColombianAmount
} from './financialMath.js';

export const TRANSACTION_TYPES = Object.freeze([
  'expense',
  'income',
  'card_payment',
  'loan_payment',
  'friend_lend',
  'friend_borrow',
  'friend_payback',
  'friend_receive_payback'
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
    friends: state.friends || []
  };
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

  if (!createMissingTarget && tx.type !== 'expense' && tx.type !== 'income' && !targetName) {
    return { ok: false, reason: 'missing_target', state: current };
  }

  let { balance, cards, vehicleLoans, friends } = current;
  let finalDate = originalDate;
  const extra = {};

  if (tx.type === 'expense') {
    finalDate = adjustTransactionAccountingDate(
      originalDate,
      targetName ? 'card' : 'cash',
      targetName,
      cards
    );
  }

  switch (tx.type) {
    case 'expense': {
      if (!targetName) {
        balance -= amount;
        break;
      }

      const cardIndex = cards.findIndex(c => isSameName(c.name, targetName));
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
            name: targetName,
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
      const index = list.findIndex(item => isSameName(item.name, targetName));

      if (index === -1 && !createMissingTarget) {
        return { ok: false, reason: 'unknown_target', state: current };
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

  const transaction = {
    ...tx,
    ...extra,
    id: txId,
    type: tx.type,
    amount,
    category: tx.category || (tx.type === 'income' ? 'Ingresos' : 'Otros'),
    description: tx.description || defaultDescription,
    originalDate,
    date: finalDate,
    targetName,
    installments,
    interestRate
  };
  if (!PAYMENT_TYPES.has(tx.type)) {
    delete transaction.principalAmount;
  }

  return {
    ok: true,
    transaction,
    state: {
      ...current,
      balance: roundMoney(balance),
      cards,
      vehicleLoans,
      friends,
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
  let { balance, cards, vehicleLoans, friends } = current;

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
      transactions: current.transactions.filter(t => t.id !== id)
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

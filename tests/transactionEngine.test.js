import { describe, it, expect } from 'vitest';
import {
  applyTransaction,
  revertTransaction,
  mergeRemoteTransactions,
  isSameName
} from '../src/utils/transactionEngine.js';

const REF = new Date(2026, 11, 11, 21, 30); // 11 dic 2026, 21:30 hora local
let seq = 0;
const genId = () => `id-${++seq}`;

function baseState(overrides = {}) {
  return {
    balance: 1000000,
    transactions: [],
    cards: [{ name: 'Visa Bancolombia', limit: 4000000, balance: 200000, cutoffDay: 15, paymentDay: 5, deferredPurchases: [] }],
    vehicleLoans: [{ name: 'Crédito Tracker', balance: 5000000 }],
    friends: [{ name: 'Juan', type: 'por_pagar', balance: 50000 }],
    ...overrides
  };
}

const opts = { referenceDate: REF, generateId: genId };

describe('applyTransaction', () => {
  it('no muta el estado de entrada', () => {
    const state = baseState();
    const snapshot = structuredClone(state);
    applyTransaction(state, { type: 'expense', amount: 50000, targetName: 'Visa Bancolombia', date: '2026-12-01' }, opts);
    expect(state).toEqual(snapshot);
  });

  it('gasto en efectivo descuenta del saldo y conserva la fecha', () => {
    const r = applyTransaction(baseState(), { type: 'expense', amount: '150.000', date: '2026-12-10' }, opts);
    expect(r.ok).toBe(true);
    expect(r.state.balance).toBe(850000);
    expect(r.transaction.amount).toBe(150000);
    expect(r.transaction.date).toBe('2026-12-10');
  });

  it('diferido calcula cuotas restantes con la fecha ORIGINAL (no la ajustada al corte)', () => {
    const r = applyTransaction(baseState(), {
      type: 'expense', amount: 600000, installments: 6, targetName: 'Visa Bancolombia', date: '2026-11-20'
    }, opts);
    const card = r.state.cards[0];
    expect(r.transaction.date).toBe('2026-12-05'); // después del corte → fecha de pago siguiente
    expect(r.transaction.originalDate).toBe('2026-11-20');
    expect(card.deferredPurchases[0].remainingInstallments).toBe(5);
    expect(card.balance).toBe(200000 + 500000);
  });

  it('acota remainingInstallments explícito al total de cuotas', () => {
    const r = applyTransaction(baseState(), {
      type: 'expense', amount: 300000, installments: 3, remainingInstallments: 9, targetName: 'Visa Bancolombia', date: '2026-12-01'
    }, opts);
    expect(r.state.cards[0].deferredPurchases[0].remainingInstallments).toBe(3);
  });

  it('encuentra la tarjeta ignorando tildes y mayúsculas', () => {
    expect(isSameName('VISA bancolómbia', 'Visa Bancolombia')).toBe(true);
    const r = applyTransaction(baseState(), { type: 'expense', amount: 1000, targetName: 'VISA BANCOLÓMBIA', date: '2026-12-01' }, opts);
    expect(r.state.cards).toHaveLength(1);
    expect(r.state.cards[0].balance).toBe(201000);
  });

  it('modo estricto rechaza tarjetas inexistentes en vez de crearlas', () => {
    const tx = { type: 'expense', amount: 1000, targetName: 'Visa *1234', date: '2026-12-01' };
    const strict = applyTransaction(baseState(), tx, { ...opts, createMissingTarget: false });
    expect(strict).toMatchObject({ ok: false, reason: 'unknown_target' });

    const lenient = applyTransaction(baseState(), tx, opts);
    expect(lenient.state.cards).toHaveLength(2);
  });

  it('modo estricto rechaza pagos a créditos inexistentes sin tocar el saldo', () => {
    const r = applyTransaction(baseState(), { type: 'loan_payment', amount: 1000, targetName: 'Otro crédito' }, { ...opts, createMissingTarget: false });
    expect(r.ok).toBe(false);
    expect(r.state.balance).toBe(1000000);
  });

  it('rechaza montos inválidos', () => {
    expect(applyTransaction(baseState(), { type: 'income', amount: 'abc' }, opts)).toMatchObject({ ok: false, reason: 'invalid_amount' });
    expect(applyTransaction(baseState(), { type: 'income', amount: -5 }, opts)).toMatchObject({ ok: false, reason: 'invalid_amount' });
  });
});

describe('pagos y reversión exacta', () => {
  it('pago mayor a la deuda: el saldo baja completo, la deuda llega a 0 y la reversión es exacta', () => {
    const state = baseState({ balance: 100000 });
    const paid = applyTransaction(state, { type: 'card_payment', amount: 500000, targetName: 'Visa Bancolombia' }, opts);
    expect(paid.state.balance).toBe(-400000); // ya no se recorta a 0
    expect(paid.state.cards[0].balance).toBe(0);
    expect(paid.transaction.principalAmount).toBe(200000);

    const reverted = revertTransaction(paid.state, paid.transaction.id);
    expect(reverted.state.balance).toBe(100000);
    expect(reverted.state.cards[0].balance).toBe(200000);
    expect(reverted.state.transactions).toHaveLength(0);
  });

  it('pago de crédito vehicular y su reversión', () => {
    const paid = applyTransaction(baseState(), { type: 'loan_payment', amount: 680000, targetName: 'crédito tracker' }, opts);
    expect(paid.state.vehicleLoans[0].balance).toBe(4320000);
    const reverted = revertTransaction(paid.state, paid.transaction.id);
    expect(reverted.state.vehicleLoans[0].balance).toBe(5000000);
    expect(reverted.state.balance).toBe(1000000);
  });

  it('pago a amigo y su reversión', () => {
    const paid = applyTransaction(baseState(), { type: 'friend_payback', amount: 80000, targetName: 'Juan' }, opts);
    expect(paid.state.friends[0].balance).toBe(0);
    expect(paid.state.balance).toBe(920000);
    const reverted = revertTransaction(paid.state, paid.transaction.id);
    expect(reverted.state.friends[0].balance).toBe(50000);
    expect(reverted.state.balance).toBe(1000000);
  });

  it('revertir un diferido quita las cuotas pendientes de la tarjeta', () => {
    const added = applyTransaction(baseState(), {
      type: 'expense', amount: 600000, installments: 6, targetName: 'Visa Bancolombia', date: '2026-12-01'
    }, opts);
    const reverted = revertTransaction(added.state, added.transaction.id);
    expect(reverted.state.cards[0].balance).toBe(200000);
    expect(reverted.state.cards[0].deferredPurchases).toHaveLength(0);
  });

  it('revertir un diferido ya pagado por completo no descuenta deuda', () => {
    const added = applyTransaction(baseState(), {
      type: 'expense', amount: 600000, installments: 6, remainingInstallments: 0, targetName: 'Visa Bancolombia', date: '2025-01-01'
    }, opts);
    expect(added.state.cards[0].balance).toBe(200000);
    const reverted = revertTransaction(added.state, added.transaction.id);
    expect(reverted.state.cards[0].balance).toBe(200000);
  });
});

describe('mergeRemoteTransactions (conflicto 412)', () => {
  it('reaplica en orden las transacciones que solo existen en la nube, incluyendo su efecto en saldos', () => {
    const local = baseState();
    // Lo que hizo la sincronización de correos sobre la misma base
    let remote = applyTransaction(baseState(), { type: 'expense', amount: 30000, date: '2026-12-09', description: 'Almuerzo' }, opts).state;
    remote = applyTransaction(remote, { type: 'expense', amount: 90000, installments: 3, targetName: 'Visa Bancolombia', date: '2026-12-10' }, opts).state;

    const { state, mergedCount } = mergeRemoteTransactions(local, remote.transactions, opts);
    expect(mergedCount).toBe(2);
    expect(state.balance).toBe(remote.balance);
    expect(state.cards[0].balance).toBe(remote.cards[0].balance);
    expect(state.cards[0].deferredPurchases).toHaveLength(1);
    expect(state.transactions.map(t => t.id)).toEqual(remote.transactions.map(t => t.id));
  });

  it('no duplica transacciones que ya existen localmente', () => {
    const added = applyTransaction(baseState(), { type: 'income', amount: 1000 }, opts);
    const { mergedCount, state } = mergeRemoteTransactions(added.state, added.state.transactions, opts);
    expect(mergedCount).toBe(0);
    expect(state.balance).toBe(added.state.balance);
  });
});

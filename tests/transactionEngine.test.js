import { describe, it, expect } from 'vitest';
import {
  applyTransaction,
  revertTransaction,
  updateTransaction,
  mergeRemoteTransactions,
  isSameName,
  findCardIndex,
  extractLast4FromTarget,
  upsertCardInList,
  upsertVehicleLoanInList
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

describe('emparejamiento por últimos 4 dígitos (last4)', () => {
  it('resuelve T.Cred *9351, *9351 y 9351 al nombre canónico y respeta cutoffDay de la tarjeta', () => {
    const stateWithLast4 = baseState({
      cards: [{ name: 'Visa Bancolombia', last4: '9351', limit: 4000000, balance: 200000, cutoffDay: 15, paymentDay: 5, deferredPurchases: [] }]
    });

    expect(extractLast4FromTarget('T.Cred *9351')).toBe('9351');
    expect(findCardIndex(stateWithLast4.cards, '*9351')).toBe(0);
    expect(findCardIndex(stateWithLast4.cards, '9351')).toBe(0);

    const r = applyTransaction(
      stateWithLast4,
      { type: 'expense', amount: 201800, targetName: 'T.Cred *9351', date: '2026-12-18' },
      { ...opts, createMissingTarget: false }
    );
    expect(r.ok).toBe(true);
    expect(r.transaction.targetName).toBe('Visa Bancolombia');
    // 18 > cutoffDay 15 -> pasa a fecha de pago del mes siguiente (2027-01-05)
    expect(r.transaction.date).toBe('2027-01-05');
    expect(r.state.cards[0].balance).toBe(401800);
  });

  it('rechaza si dos tarjetas comparten el mismo last4 por ambigüedad', () => {
    const ambiguous = baseState({
      cards: [
        { name: 'Tarjeta A', last4: '9351', limit: 1000000, balance: 0, cutoffDay: 15, paymentDay: 5, deferredPurchases: [] },
        { name: 'Tarjeta B', last4: '9351', limit: 1000000, balance: 0, cutoffDay: 20, paymentDay: 10, deferredPurchases: [] }
      ]
    });
    expect(findCardIndex(ambiguous.cards, '*9351')).toBe(-1);
    const r = applyTransaction(
      ambiguous,
      { type: 'expense', amount: 50000, targetName: '*9351', date: '2026-12-10' },
      { ...opts, createMissingTarget: false }
    );
    expect(r).toMatchObject({ ok: false, reason: 'unknown_target' });
  });
});

describe('upsertCardInList y upsertVehicleLoanInList', () => {
  it('crea tarjeta nueva con last4 y diferidos, y luego actualiza por last4 sin duplicar diferidos', () => {
    const initial = [
      { name: 'Visa LifeMiles', last4: '9351', limit: 4000000, balance: 100000, cutoffDay: 30, paymentDay: 15, deferredPurchases: [] }
    ];

    const created = upsertCardInList(initial, {
      name: 'Banco Falabella',
      last4: '4422',
      limit: 5000000,
      balance: 1200000,
      cutoffDay: 15,
      paymentDay: 5,
      deferredPurchases: [
        { description: 'Mercado Libre TV', amount: 1200000, installments: 12, remainingInstallments: 10, interestRate: 28, date: '2026-10-15' }
      ]
    }, { generateId: genId });

    expect(created.action).toBe('created');
    expect(created.cards).toHaveLength(2);
    expect(created.cards[1].deferredPurchases).toHaveLength(1);

    // Segundo extracto llega con nombre ligeramente distinto pero mismo last4 y mismo diferido actualizado a 9 cuotas
    const updated = upsertCardInList(created.cards, {
      name: 'Falabella CMR',
      last4: '4422',
      limit: 5000000,
      balance: 1100000,
      cutoffDay: 15,
      paymentDay: 5,
      deferredPurchases: [
        { description: 'Mercado Libre TV', amount: 1200000, installments: 12, remainingInstallments: 9, interestRate: 28, date: '2026-10-15' },
        { description: 'Zara Colombia', amount: 300000, installments: 3, remainingInstallments: 3, interestRate: 0, date: '2026-12-01' }
      ]
    }, { generateId: genId });

    expect(updated.action).toBe('updated');
    expect(updated.cards).toHaveLength(2);
    expect(updated.card.name).toBe('Banco Falabella');
    expect(updated.card.balance).toBe(1100000);
    expect(updated.card.deferredPurchases).toHaveLength(2);
    expect(updated.card.deferredPurchases[0].remainingInstallments).toBe(9);
  });

  it('crea y actualiza créditos de vehículo sin duplicar por nombre', () => {
    const c1 = upsertVehicleLoanInList([], {
      name: 'Crédito Vehículo Banco de Occidente',
      totalAmount: 45000000,
      balance: 32000000,
      monthlyPayment: 1150000,
      interestRate: 14.5
    });
    expect(c1.action).toBe('created');
    expect(c1.vehicleLoans).toHaveLength(1);

    const c2 = upsertVehicleLoanInList(c1.vehicleLoans, {
      name: 'credito vehiculo banco de occidente',
      totalAmount: 45000000,
      balance: 31100000,
      monthlyPayment: 1150000,
      interestRate: 14.2
    });
    expect(c2.action).toBe('updated');
    expect(c2.vehicleLoans).toHaveLength(1);
    expect(c2.loan.balance).toBe(31100000);
    expect(c2.loan.interestRate).toBe(14.2);
  });

  it('marca automáticamente un pago anual cuando la descripción del gasto coincide (p. ej. SOAT por correo)', () => {
    const base = {
      balance: 1000000,
      transactions: [],
      cards: [{ name: 'Visa LifeMiles', balance: 0, cutoffDay: 15, paymentDay: 30, deferredPurchases: [] }],
      vehicleLoans: [],
      friends: [],
      annualPayments: [
        { id: 'annual-soat', name: 'SOAT', category: 'Transporte', amount: 542700, dueDate: '2026-12-10', frequencyMonths: 12, lastPaidDate: '2025-12-10' }
      ]
    };

    const res = applyTransaction(base, {
      type: 'expense',
      amount: 544700,
      date: '2026-12-14',
      description: 'Seguros Mundial SOAT',
      category: 'Transporte',
      targetName: 'Visa LifeMiles',
      installments: 1
    });

    expect(res.ok).toBe(true);
    expect(res.transaction.annualPaymentId).toBe('annual-soat');
    expect(res.state.annualPayments[0].lastPaidDate).toBe('2026-12-14');
    expect(res.state.annualPayments[0].dueDate).toBe('2027-12-10');
  });

  it('empareja loan_payment por subcadena (p. ej. "Banco de Occidente" → "Crédito Vehículo Banco de Occidente")', () => {
    const base = {
      balance: 5000000,
      transactions: [],
      cards: [],
      vehicleLoans: [
        { name: 'Crédito Vehículo Banco de Occidente', totalAmount: 42000000, balance: 22874820, monthlyPayment: 1600000 }
      ],
      friends: [],
      annualPayments: []
    };

    const res = applyTransaction(base, {
      type: 'loan_payment',
      amount: 1600000,
      date: '2026-12-15',
      description: 'Pago PSE Banco de Occidente',
      targetName: 'Banco de Occidente'
    }, { createMissingTarget: false });

    expect(res.ok).toBe(true);
    expect(res.transaction.targetName).toBe('Crédito Vehículo Banco de Occidente');
    expect(res.state.balance).toBe(3400000);
    expect(res.state.vehicleLoans[0].balance).toBe(21274820);
  });

  it('actualiza categoría, descripción y fecha sin alterar saldos', () => {
    const base = {
      balance: 1000000,
      transactions: [
        { id: 'tx-1', type: 'expense', amount: 85000, date: '2026-12-14', description: 'Crepes', category: 'Alimentación', targetName: '' }
      ],
      cards: [],
      vehicleLoans: [],
      friends: [],
      annualPayments: []
    };

    const res = updateTransaction(base, 'tx-1', { category: 'Salidas', description: 'Crepes & Waffles', date: '2026-12-15' });
    expect(res.ok).toBe(true);
    expect(res.transaction.category).toBe('Salidas');
    expect(res.transaction.description).toBe('Crepes & Waffles');
    expect(res.transaction.date).toBe('2026-12-15');
    expect(res.state.balance).toBe(1000000);
  });
});

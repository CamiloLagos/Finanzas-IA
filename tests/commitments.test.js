import { describe, it, expect } from 'vitest';
import { applyTransaction, revertTransaction } from '../src/utils/transactionEngine.js';
import {
  addMonthsISO,
  nextDueDate,
  summarizeHousingProject,
  summarizeAnnualPayments,
  findAnnualPaymentByText
} from '../src/utils/commitments.js';
import { parseTransactionTextLocal } from '../src/services/aiParser.js';

const REF = new Date(2026, 11, 11); // 11 dic 2026

const baseState = () => ({
  balance: 5_000_000,
  transactions: [],
  cards: [{ name: 'Visa', balance: 0, limit: 5_000_000, deferredPurchases: [] }],
  vehicleLoans: [],
  friends: [],
  housingProjects: [{ id: 'h1', name: 'Apto Prueba', downPaymentTotal: 60_000_000, paidAmount: 10_000_000, monthlyInstallment: 2_000_000, endDate: '2027-11-30' }],
  annualPayments: [{ id: 'a1', name: 'SOAT', category: 'Transporte', amount: 900_000, dueDate: '2027-01-10', frequencyMonths: 12 }]
});

describe('fechas de compromisos', () => {
  it('suma meses respetando fin de mes', () => {
    expect(addMonthsISO('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonthsISO('2026-12-10', 12)).toBe('2027-12-10');
  });

  it('el siguiente vencimiento es un ciclo después, o desde el pago si se pagó muy tarde', () => {
    expect(nextDueDate('2027-01-10', '2026-12-20', 12)).toBe('2028-01-10'); // pago anticipado
    expect(nextDueDate('2027-01-10', '2027-02-01', 12)).toBe('2028-01-10'); // pago un poco tarde
    expect(nextDueDate('2025-01-10', '2026-12-11', 12)).toBe('2027-12-11'); // SOAT vencido hace tiempo
  });
});

describe('motor: abonos a la cuota inicial', () => {
  it('descuenta del saldo y suma al avance; revertir deja todo igual', () => {
    const r = applyTransaction(baseState(), { type: 'housing_payment', amount: 2_000_000 }, { referenceDate: REF });
    expect(r.ok).toBe(true);
    expect(r.state.balance).toBe(3_000_000);
    expect(r.state.housingProjects[0].paidAmount).toBe(12_000_000);
    expect(r.transaction).toMatchObject({ targetName: 'Apto Prueba', category: 'Vivienda', fundingSource: 'balance' });

    const back = revertTransaction(r.state, r.transaction.id);
    expect(back.state.balance).toBe(5_000_000);
    expect(back.state.housingProjects[0].paidAmount).toBe(10_000_000);
  });

  it('con cesantías/subsidio (externo) no toca el saldo', () => {
    const r = applyTransaction(baseState(), { type: 'housing_payment', amount: 6_000_000, fundingSource: 'external', targetName: 'apto prueba' });
    expect(r.state.balance).toBe(5_000_000);
    expect(r.state.housingProjects[0].paidAmount).toBe(16_000_000);
    expect(revertTransaction(r.state, r.transaction.id).state.balance).toBe(5_000_000);
  });

  it('rechaza el abono si no hay proyecto, o si hay varios y no se dice cuál', () => {
    expect(applyTransaction({ ...baseState(), housingProjects: [] }, { type: 'housing_payment', amount: 1 }).reason).toBe('no_housing_project');
    const two = { ...baseState(), housingProjects: [...baseState().housingProjects, { id: 'h2', name: 'Lote', downPaymentTotal: 1 }] };
    expect(applyTransaction(two, { type: 'housing_payment', amount: 1 }).reason).toBe('unknown_target');
    expect(applyTransaction(two, { type: 'housing_payment', amount: 1, targetName: 'Lote' }).ok).toBe(true);
  });

  it('el bot (createMissingTarget:false) acepta el abono sin targetName si hay un solo proyecto', () => {
    const r = applyTransaction(baseState(), { type: 'housing_payment', amount: 100 }, { createMissingTarget: false });
    expect(r.ok).toBe(true);
  });
});

describe('motor: pagos anuales', () => {
  it('un gasto ligado al SOAT corre el vencimiento y revertir lo restaura', () => {
    const r = applyTransaction(baseState(), { type: 'expense', amount: 950_000, annualPaymentName: 'soat', category: 'Otros', date: '2026-12-11' });
    expect(r.state.annualPayments[0]).toMatchObject({ dueDate: '2028-01-10', lastPaidDate: '2026-12-11' });
    expect(r.transaction).toMatchObject({ annualPaymentId: 'a1', category: 'Transporte' });
    expect(r.transaction.annualPaymentName).toBeUndefined();

    const back = revertTransaction(r.state, r.transaction.id).state;
    expect(back.annualPayments[0]).toMatchObject({ dueDate: '2027-01-10', lastPaidDate: '' });
    expect(back.balance).toBe(5_000_000);
  });

  it('pagado con tarjeta: sube la deuda de la tarjeta y también corre el vencimiento', () => {
    const r = applyTransaction(baseState(), { type: 'expense', amount: 900_000, targetName: 'Visa', annualPaymentId: 'a1', date: '2026-12-11' });
    expect(r.state.cards[0].balance).toBe(900_000);
    expect(r.state.balance).toBe(5_000_000);
    expect(r.state.annualPayments[0].dueDate).toBe('2028-01-10');
  });

  it('no muta el estado ni la transacción de entrada', () => {
    const state = baseState();
    const tx = { type: 'expense', amount: 1, annualPaymentName: 'SOAT' };
    applyTransaction(state, tx);
    expect(state.annualPayments[0].dueDate).toBe('2027-01-10');
    expect(tx.annualPaymentName).toBe('SOAT');
  });
});

describe('resúmenes', () => {
  it('proyecto de vivienda: avance, cuota necesaria y alerta si la cuota no alcanza', () => {
    const s = summarizeHousingProject(baseState().housingProjects[0], REF);
    expect(s.pending).toBe(50_000_000);
    expect(s.monthsLeft).toBe(12); // dic 2026 … nov 2027
    expect(s.requiredMonthly).toBe(Math.ceil(50_000_000 / 12));
    expect(s.status).toBe('atrasado');
    expect(s.gapAtEnd).toBe(26_000_000);
    const ok = summarizeHousingProject({ ...baseState().housingProjects[0], monthlyInstallment: 5_000_000 }, REF);
    expect(ok.status).toBe('al_dia');
  });

  it('pagos anuales: vencidos, próximos y provisión mensual', () => {
    const s = summarizeAnnualPayments([
      { id: '1', name: 'SOAT', amount: 1_200_000, dueDate: '2027-01-10', frequencyMonths: 12 },
      { id: '2', name: 'Predial', amount: 2_400_000, dueDate: '2026-11-30', frequencyMonths: 12 },
      { id: '3', name: 'Seguro', amount: 600_000, dueDate: '2027-06-01', frequencyMonths: 6 }
    ], REF);
    expect(s.overdue.map(i => i.name)).toEqual(['Predial']);
    expect(s.upcoming.map(i => i.name)).toEqual(['SOAT']);
    expect(s.monthlyProvision).toBe(100_000 + 200_000 + 100_000);
    expect(s.totalYearly).toBe(1_200_000 + 2_400_000 + 1_200_000);
  });

  it('encuentra el pago anual por nombre o palabra clave', () => {
    const list = [{ name: 'SOAT Carro' }, { name: 'Impuesto predial' }, { name: 'Revisión técnico-mecánica' }];
    expect(findAnnualPaymentByText(list, 'pague el soat carro')).toBe(0);
    expect(findAnnualPaymentByText(list, 'pague el predial')).toBe(1);
    expect(findAnnualPaymentByText(list, 'la tecnomecanica 250 mil')).toBe(2);
    expect(findAnnualPaymentByText(list, 'almuerzo')).toBe(-1);
  });
});

describe('parser local', () => {
  const st = baseState();
  it.each([
    ['pagué la cuota del apartamento, 1.5 millones', 'housing_payment', 1_500_000, undefined],
    ['abono de cesantías a la cuota inicial, 6 millones', 'housing_payment', 6_000_000, 'external'],
    ['pagué la cuota de la casa 1.500.000', 'housing_payment', 1_500_000, undefined]
  ])('"%s" → %s', (text, type, amount, funding) => {
    const r = parseTransactionTextLocal(text, st);
    expect(r).toMatchObject({ success: true, type, amount, targetName: 'Apto Prueba' });
    expect(r.fundingSource).toBe(funding);
  });

  it('"mercado para la casa" sigue siendo un gasto normal', () => {
    expect(parseTransactionTextLocal('gaste 20 mil en mercado para la casa', st).type).toBe('expense');
  });

  it('"pagué el soat" queda ligado al pago anual', () => {
    const r = parseTransactionTextLocal('pagué el soat 950 mil', st);
    expect(r).toMatchObject({ type: 'expense', amount: 950_000, annualPaymentName: 'SOAT', category: 'Transporte' });
  });
});

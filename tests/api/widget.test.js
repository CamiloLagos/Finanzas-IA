import { describe, it, expect } from 'vitest';
import { buildWidgetSummary } from '../../api/src/lib/widgetSummary.js';

const NOW = new Date(Date.UTC(2026, 11, 11, 17, 30)); // 11 dic 2026 12:30 America/Bogota

describe('buildWidgetSummary (Semáforo Financiero)', () => {
  it('devuelve ROJO cuando las obligaciones pendientes del mes superan el saldo disponible', () => {
    const state = {
      balance: 1500000,
      fixedSalary: 3500000,
      cards: [
        { name: 'Banco Falabella CMR', balance: 250000, paymentDay: 15, deferredPurchases: [] },
        {
          name: 'RappiCard',
          balance: 2000000,
          paymentDay: 1,
          deferredPurchases: [{ description: 'Alivios', amount: 1800000, installments: 6, remainingInstallments: 6, interestRate: 23.14 }]
        }
      ],
      vehicleLoans: [
        { name: 'Crédito Vehículo', balance: 20000000, monthlyPayment: 1600000 }
      ],
      recurringBills: [
        { name: 'Internet', keyword: 'internet', amount: 120000 }
      ],
      transactions: []
    };

    const res = buildWidgetSummary(state, { timeZone: 'America/Bogota', now: NOW });
    expect(res.status).toBe('red');
    expect(res.label).toBe('FRENO TOTAL');
    expect(res.pendingObligations).toBeGreaterThan(1500000);
    expect(res.availableAfterObligations).toBeLessThan(0);
    expect(res.dailySafeSpend).toBe(0);
    expect(res.advice.toLowerCase()).toContain('no gastes extras');
    expect(res.upcomingPayments[0].name).toBe('Banco Falabella CMR'); // día 15 en 4 días vs día 1 próximo mes
  });

  it('devuelve AMARILLO cuando cubre obligaciones pero el presupuesto diario libre es menor a $50.000', () => {
    const state = {
      balance: 2200000,
      fixedSalary: 0,
      cards: [{ name: 'Visa LifeMiles', balance: 1500000, paymentDay: 16, deferredPurchases: [] }],
      vehicleLoans: [],
      recurringBills: [],
      transactions: []
    };
    // Quedan 21 días en diciembre (11 al 31): (2.200.000 - 1.500.000) / 21 = 33.333 / día
    const res = buildWidgetSummary(state, { timeZone: 'America/Bogota', now: NOW });
    expect(res.status).toBe('yellow');
    expect(res.label).toBe('MODO CUIDADO');
    expect(res.availableAfterObligations).toBe(700000);
    expect(res.dailySafeSpend).toBe(33333);
    expect(res.advice).toContain('/día libres');
  });

  it('excluye obligaciones ya pagadas este mes y devuelve VERDE con holgura suficiente', () => {
    const state = {
      balance: 5000000,
      fixedSalary: 4000000,
      cards: [
        { name: 'Visa LifeMiles', balance: 1200000, paymentDay: 16, deferredPurchases: [] },
        { name: 'Amex', balance: 3000000, paymentDay: 2, deferredPurchases: [] }
      ],
      vehicleLoans: [
        { name: 'Crédito Vehículo', balance: 20000000, monthlyPayment: 1600000 }
      ],
      recurringBills: [
        { name: 'Internet', keyword: 'internet', amount: 120000 }
      ],
      transactions: [
        { id: '1', type: 'income', amount: 4000000, description: 'Nómina diciembre', date: '2026-12-05' },
        { id: '2', type: 'loan_payment', amount: 1600000, targetName: 'Crédito Vehículo', description: 'Cuota', date: '2026-12-06' },
        { id: '3', type: 'card_payment', amount: 3000000, targetName: 'Amex', description: 'Pago Tarjeta: Amex', date: '2026-12-07' },
        { id: '4', type: 'expense', amount: 120000, description: 'Pago Internet fibra', date: '2026-12-08' }
      ]
    };

    const res = buildWidgetSummary(state, { timeZone: 'America/Bogota', now: NOW });
    expect(res.pendingIncome).toBe(0);
    expect(res.pendingObligations).toBe(1200000); // solo queda Visa LifeMiles sin pagar este mes
    expect(res.availableAfterObligations).toBe(3800000);
    expect(res.status).toBe('green');
    expect(res.label).toBe('BAJO CONTROL');
    expect(res.advice).toContain('Amex'); // tarjeta con mayor deuda actual para abono extra
  });

  it('marca PAGOS VENCIDOS con el pronóstico y dice qué pagar con la próxima nómina', () => {
    const state = {
      balance: 0,
      fixedSalary: 7400000,
      forecastSettings: { payDays: [15, 30] },
      cards: [{
        name: 'RappiCard', balance: 2600000, cutoffDay: 19, paymentDay: 1, deferredPurchases: [],
        lastStatement: { cutoffDate: '2026-11-19', dueDate: '2026-12-01', totalDue: 2600000, minDue: 477000 }
      }],
      vehicleLoans: [{
        name: 'Crédito Vehículo', balance: 20000000, monthlyPayment: 1600000, paymentDay: 5,
        lastStatement: { cutoffDate: '2026-12-05', dueDate: '2026-12-05', totalDue: 3440000, minDue: 3440000 }
      }],
      recurringBills: [],
      annualPayments: [{ id: 'a1', name: 'SOAT', amount: 540000, dueDate: '2026-12-10' }],
      transactions: []
    };
    const res = buildWidgetSummary(state, { timeZone: 'America/Bogota', now: NOW });
    expect(res.status).toBe('red');
    expect(res.label).toBe('PAGOS VENCIDOS');
    expect(res.forecast.overdueTotal).toBe(3440000 + 540000 + 477000);
    expect(res.forecast.overdueCount).toBe(3);
    expect(res.forecast.nextPayday.date).toBe('2026-12-15');
    expect(res.forecast.nextPayday.payments[0]).toMatchObject({ label: 'Crédito Vehículo', amount: 3440000, overdue: true });
    expect(res.forecast.spendingCapacity).toBe(0);
    expect(res.advice).toContain('Crédito Vehículo');
    expect(res.upcomingPayments[0]).toMatchObject({ name: 'RappiCard', amountDue: 477000, overdue: true });
  });
});

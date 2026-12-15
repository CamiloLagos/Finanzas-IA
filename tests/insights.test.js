import { describe, it, expect } from 'vitest';
import {
  simulateDebtPayoff,
  evaluateCategoryBudgets,
  detectBudgetAlerts,
  detectSubscriptionsAndAntExpenses,
  summarizeInvestments,
  calculateRealNetWorth,
  buildWeeklyTelegramSummary,
  buildDailyBriefNotification
} from '../src/utils/insights.js';

describe('simulateDebtPayoff (Avalancha vs Bola de Nieve)', () => {
  it('ahorra intereses con abono extra y prioriza tasa alta en avalancha', () => {
    const cards = [
      {
        name: 'Visa LifeMiles',
        balance: 3250000,
        deferredPurchases: [
          { id: '1', description: 'TV', amount: 1500000, installments: 12, remainingInstallments: 10, interestRate: 12 },
          { id: '2', description: 'Viaje', amount: 2400000, installments: 12, remainingInstallments: 10, interestRate: 30 }
        ]
      }
    ];

    const res = simulateDebtPayoff({ cards, vehicleLoans: [], extraPayment: 1000000, mode: 'one_time' });
    expect(res.hasDebts).toBe(true);
    expect(res.avalanche.totalInterest).toBeLessThan(res.baseline.totalInterest);
    expect(res.avalanche.interestSaved).toBeGreaterThan(0);
    expect(res.avalanche.firstMonthExtraAllocations[0].label).toContain('Viaje');
    expect(res.snowball.firstMonthExtraAllocations[0].label).toContain('TV');
    expect(res.recommended).toBe('avalanche');
  });

  it('maneja estado sin deudas sin errores', () => {
    const res = simulateDebtPayoff({ cards: [], vehicleLoans: [], extraPayment: 500000 });
    expect(res.hasDebts).toBe(false);
    expect(res.totalDebt).toBe(0);
  });
});

describe('evaluateCategoryBudgets y detectBudgetAlerts', () => {
  it('clasifica ok, warning (80%) y exceeded (100%) correctamente', () => {
    const txs = [
      { type: 'expense', category: 'Alimentación', amount: 850000, date: '2026-12-05' },
      { type: 'expense', category: 'Compras', amount: 520000, date: '2026-12-08' },
      { type: 'expense', category: 'Transporte', amount: 100000, date: '2026-12-09' },
      { type: 'expense', category: 'Alimentación', amount: 900000, date: '2026-11-10' } // otro mes
    ];
    const budgets = { Alimentación: 1000000, Compras: 500000, Transporte: 400000 };
    const res = evaluateCategoryBudgets(txs, budgets, '2026-12');

    expect(res.rows.find(r => r.category === 'Compras').status).toBe('exceeded');
    expect(res.rows.find(r => r.category === 'Alimentación').status).toBe('warning');
    expect(res.rows.find(r => r.category === 'Transporte').status).toBe('ok');
    expect(res.alerts).toHaveLength(2);
  });

  it('dispara alerta solo cuando cruza de ok a warning o de warning a exceeded', () => {
    const budgets = { Alimentación: 500000 };
    const prev = {
      categoryBudgets: budgets,
      transactions: [{ type: 'expense', category: 'Alimentación', amount: 300000, date: '2026-12-02' }]
    };
    const next = {
      categoryBudgets: budgets,
      transactions: [
        ...prev.transactions,
        { type: 'expense', category: 'Alimentación', amount: 150000, date: '2026-12-10' }
      ]
    };

    const alerts = detectBudgetAlerts(prev, next, '2026-12');
    expect(alerts).toHaveLength(1);
    expect(alerts[0].status).toBe('warning');
    expect(alerts[0].percent).toBe(90);

    // Si ya estaba en warning y sigue en warning, no repite alerta
    const nextStillWarning = {
      categoryBudgets: budgets,
      transactions: [
        ...next.transactions,
        { type: 'expense', category: 'Alimentación', amount: 10000, date: '2026-12-11' }
      ]
    };
    expect(detectBudgetAlerts(next, nextStillWarning, '2026-12')).toHaveLength(0);
  });
});

describe('detectSubscriptionsAndAntExpenses', () => {
  it('detecta suscripciones repetidas y gastos hormiga del mes', () => {
    const txs = [
      { type: 'expense', description: 'Google Play AI Pro', category: 'Servicios', amount: 79000, date: '2026-11-03' },
      { type: 'expense', description: 'Google Play AI Pro', category: 'Servicios', amount: 79000, date: '2026-12-03' },
      { type: 'expense', description: 'Café Juan Valdez', category: 'Alimentación', amount: 18000, date: '2026-12-05' },
      { type: 'expense', description: 'Farmatodo', category: 'Salud', amount: 25000, date: '2026-12-06' },
      { type: 'expense', description: 'Mercado Mes', category: 'Alimentación', amount: 400000, date: '2026-12-07' }
    ];

    const res = detectSubscriptionsAndAntExpenses(txs, { yearMonth: '2026-12', antThreshold: 50000 });
    expect(res.subscriptions).toHaveLength(1);
    expect(res.subscriptions[0].annualCost).toBe(79000 * 12);
    expect(res.antExpenses.count).toBe(2);
    expect(res.antExpenses.total).toBe(43000);
  });
});

describe('Patrimonio real e inversiones', () => {
  it('calcula patrimonio neto real sumando liquidez, inversiones y vivienda menos deudas', () => {
    const inv = [
      { id: '1', name: 'Cesantías Protección', type: 'cesantias', balance: 12000000 },
      { id: '2', name: 'Skandia', type: 'pension_voluntaria', balance: 5000000 }
    ];
    expect(summarizeInvestments(inv).total).toBe(17000000);

    const nw = calculateRealNetWorth({
      balance: 4000000,
      investments: inv,
      cards: [{ name: 'Visa', balance: 3000000 }],
      vehicleLoans: [{ name: 'Occidente', balance: 10000000 }],
      friends: [{ name: 'Ana', type: 'por_cobrar', balance: 500000 }],
      housingProjects: [{ name: 'Apto', downPaymentTotal: 40000000, paidAmount: 10000000 }]
    });

    // Activos: 4M + 17M + 10M + 0.5M = 31.5M; Pasivos: 3M + 10M = 13M -> 18.5M
    expect(nw.totalAssets).toBe(31500000);
    expect(nw.totalLiabilities).toBe(13000000);
    expect(nw.realNetWorth).toBe(18500000);
  });
});

describe('buildWeeklyTelegramSummary', () => {
  it('genera reporte semanal con top gastos, vencimientos y alertas de presupuesto', () => {
    const msg = buildWeeklyTelegramSummary({
      balance: 2500000,
      transactions: [
        { type: 'expense', description: 'Restaurante', category: 'Alimentación', amount: 180000, date: '2026-12-12' },
        { type: 'expense', description: 'Farmatodo', category: 'Salud', amount: 45000, date: '2026-12-10' },
        { type: 'expense', description: 'Semana previa', category: 'Compras', amount: 100000, date: '2026-12-03' }
      ],
      cards: [{ name: 'Visa LifeMiles', balance: 800000, paymentDay: 18 }],
      vehicleLoans: [{ name: 'Banco de Occidente', balance: 15000000, monthlyPayment: 1600000, paymentDay: 16 }],
      categoryBudgets: { Alimentación: 200000 }
    }, new Date(2026, 11, 14, 19, 0));

    expect(msg).toContain('Resumen semanal');
    expect(msg).toContain('Restaurante');
    expect(msg).toContain('Banco de Occidente');
    expect(msg).toContain('Presupuestos en alerta');
    expect(msg).toContain('Alimentación: 90%');
  });
});

describe('buildDailyBriefNotification (8 AM Coach)', () => {
  it('calcula cupo diario, gasto de ayer y tendencia mejorando/empeorando', () => {
    const res = buildDailyBriefNotification({
      balance: 2000000,
      transactions: [
        { type: 'expense', description: 'Almuerzo', category: 'Alimentación', amount: 45000, date: '2026-12-13' },
        { type: 'expense', description: 'Semana previa', category: 'Compras', amount: 500000, date: '2026-12-03' }
      ],
      vehicleLoans: [],
      housingProjects: [],
      annualPayments: [],
      forecastSettings: { payDays: [15, 30] }
    }, new Date(2026, 11, 14, 8, 0));

    expect(res.yesterdaySpent).toBe(45000);
    expect(res.dailyAllowance).toBe(2000000);
    expect(res.trend).toBe('improving');
    expect(res.title).toContain('Hoy puedes gastar hasta');
    expect(res.body).toContain('Vas mejorando');
  });
});

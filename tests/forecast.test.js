import { describe, it, expect } from 'vitest';
import { buildForecast, buildPaydayPlan, nextDayOfMonthAfter, projectCard, projectLoan, forecastToText } from '../src/utils/forecast.js';

const ref = new Date(2026, 11, 12, 12); // 12 dic 2026
const today = '2026-12-12';

describe('nextDayOfMonthAfter', () => {
  it('devuelve el mismo mes si el día aún no llega y ajusta al fin de mes', () => {
    expect(nextDayOfMonthAfter('2026-12-12', 16)).toBe('2026-12-16');
    expect(nextDayOfMonthAfter('2026-12-16', 16)).toBe('2027-01-16');
    expect(nextDayOfMonthAfter('2027-01-31', 30)).toBe('2027-02-28');
    expect(nextDayOfMonthAfter('2026-11-30', 30)).toBe('2026-12-30');
  });
});

describe('projectCard', () => {
  const card = {
    name: 'Visa', limit: 10000000, balance: 3000000, cutoffDay: 30, paymentDay: 16,
    lastStatement: { cutoffDate: '2026-11-30', dueDate: '2026-12-16', totalDue: 2000000, minDue: 800000 },
    deferredPurchases: [
      { id: 'd1', description: 'Portátil', amount: 2400000, installments: 24, remainingInstallments: 12, interestRate: 0, date: '2025-12-21' },
      { id: 'd2', description: 'Nevera', amount: 1200000, installments: 12, remainingInstallments: 12, interestRate: 0, date: '2026-12-05' }
    ]
  };
  const txs = [
    { type: 'expense', amount: 100000, targetName: 'Visa', date: '2026-12-03', installments: 1 },
    { type: 'expense', amount: 1200000, targetName: 'Visa', date: '2026-12-05', installments: 12 },
    { type: 'expense', amount: 50000, targetName: 'Otra', date: '2026-12-04', installments: 1 },
    { type: 'card_payment', amount: 300000, targetName: 'visa', date: '2026-12-10' }
  ];

  it('descuenta del extracto pendiente los pagos hechos después del corte', () => {
    const p = projectCard(card, txs, today, '2027-01-31');
    expect(p.pending).toMatchObject({ pendingMin: 500000, pendingTotal: 1700000, status: 'pendiente', paid: 300000 });
  });

  it('estima el próximo extracto con compras a 1 cuota y cuotas de diferidos', () => {
    const p = projectCard(card, txs, today, '2027-01-31');
    const [dec] = p.cycles;
    expect(dec).toMatchObject({ cutoffDate: '2026-12-30', dueDate: '2027-01-16', singlePurchases: 100000 });
    // Portátil 100.000 + primera cuota de la nevera 100.000
    expect(dec.deferredInstallments).toBe(200000);
    expect(dec.estimatedMin).toBe(300000);
    expect(p.available).toBe(7000000);
  });

  it('suma cargos planeados (servicios pagados con la tarjeta) al ciclo que corresponde', () => {
    const p = projectCard(card, [], today, '2027-01-31', [{ date: '2026-12-20', amount: 90000 }]);
    expect(p.cycles[0].singlePurchases).toBe(90000);
  });

  it('marca vencido un extracto sin pagar cuya fecha límite ya pasó', () => {
    const p = projectCard({ ...card, lastStatement: { cutoffDate: '2026-11-16', dueDate: '2026-12-02', totalDue: 5000000, minDue: 400000 } }, [], today, '2027-01-31');
    expect(p.pending.status).toBe('vencido');
  });
});

describe('projectLoan', () => {
  it('pide la cuenta de cobro vencida y luego las cuotas mensuales', () => {
    const loan = { name: 'Carro', balance: 20000000, monthlyPayment: 1600000, paymentDay: 5, interestRate: 18,
      lastStatement: { cutoffDate: '2026-12-05', dueDate: '2026-12-05', totalDue: 3440561, minDue: 3440561 } };
    const p = projectLoan(loan, [], today, '2027-01-31');
    expect(p.pending.status).toBe('vencido');
    expect(p.upcoming).toEqual([{ dueDate: '2027-01-05', amount: 1600000 }]);
  });

  it('sin cuenta de cobro no repite la cuota ya pagada este mes', () => {
    const loan = { name: 'Carro', monthlyPayment: 1000000, paymentDay: 20 };
    const p = projectLoan(loan, [{ type: 'loan_payment', targetName: 'Carro', amount: 1000000, date: '2026-12-01' }], today, '2027-01-31');
    expect(p.upcoming.map(u => u.dueDate)).toEqual(['2027-01-20']);
  });
});

describe('buildPaydayPlan', () => {
  it('paga primero lo vencido por gravedad y pasa lo que no alcanza al siguiente pago', () => {
    const events = [
      { kind: 'card', label: 'Tarjeta', amount: 500, date: today, dueDate: '2026-12-01', overdue: true },
      { kind: 'loan', label: 'Crédito', amount: 800, date: today, dueDate: '2026-12-05', overdue: true },
      { kind: 'bill', label: 'Luz', amount: 100, date: '2026-12-20', dueDate: '2026-12-20', overdue: false }
    ];
    const plan = buildPaydayPlan(0, [{ date: '2026-12-15', amount: 1000 }, { date: '2026-12-30', amount: 1000 }], events, today);
    const q1 = plan.find(p => p.date === '2026-12-15');
    expect(q1.payments.map(p => [p.label, p.amount, p.partial])).toEqual([['Crédito', 800, false], ['Tarjeta', 200, true]]);
    const q2 = plan.find(p => p.date === '2026-12-30');
    expect(q2.payments.map(p => [p.label, p.amount])).toEqual([['Tarjeta', 300], ['Luz', 100]]);
    expect(q2.leftover).toBe(600);
    expect(q2.unpaid).toEqual([]);
  });
});

describe('buildForecast', () => {
  const base = {
    balance: 1000000,
    fixedSalary: 4000000,
    forecastSettings: { payDays: [15, 30] },
    transactions: [],
    cards: [{ name: 'Visa', limit: 5000000, balance: 600000, cutoffDay: 30, paymentDay: 16,
      lastStatement: { cutoffDate: '2026-11-30', dueDate: '2026-12-16', totalDue: 600000, minDue: 600000 }, deferredPurchases: [] }],
    vehicleLoans: [],
    recurringBills: [
      { id: 'b1', name: 'Gas', amount: 60000, keyword: 'gas', day: 19 },
      { id: 'b2', name: 'Celsia', amount: 200000, keyword: 'celsia', day: 20, cardName: 'Visa' }
    ],
    housingProjects: [],
    annualPayments: [{ id: 'a1', name: 'SOAT', amount: 540000, dueDate: '2026-12-10', frequencyMonths: 12 }]
  };

  it('arma ingresos por quincena, marca lo vencido y calcula el saldo proyectado', () => {
    const f = buildForecast(base, { referenceDate: ref });
    expect(f.incomes.map(i => [i.date, i.amount])).toEqual([
      ['2026-12-15', 2000000], ['2026-12-30', 2000000], ['2027-01-15', 2000000], ['2027-01-30', 2000000]
    ]);
    expect(f.overdue.map(e => e.label)).toEqual(['SOAT']);
    expect(f.recommendations.some(r => /SOAT est[aá] vencido/.test(r.text))).toBe(true);
    // Celsia va al extracto de la Visa de enero, no como salida de caja en diciembre.
    expect(f.events.find(e => e.label === 'Celsia')).toBeUndefined();
    const visaJan = f.events.find(e => e.kind === 'card_next' && e.target === 'Visa' && e.dueDate === '2027-01-16');
    expect(visaJan.amount).toBe(200000);
  });

  it('la capacidad de gasto con tarjetas es lo que sobra en el peor punto del horizonte', () => {
    const f = buildForecast(base, { referenceDate: ref });
    expect(f.spendingCapacity).toBe(f.lowest.amount > 0 ? f.lowest.amount : 0);
    expect(f.spendingCapacity).toBeGreaterThan(0);
    expect(f.cardCapacity[0].capacity).toBeLessThanOrEqual(f.cards[0].available);
  });

  it('sin margen recomienda no usar las tarjetas y avisa el faltante', () => {
    const f = buildForecast({ ...base, fixedSalary: 200000 }, { referenceDate: ref });
    expect(f.spendingCapacity).toBe(0);
    expect(f.recommendations.some(r => /No uses las tarjetas/.test(r.text))).toBe(true);
    expect(f.recommendations.some(r => /faltan/.test(r.text))).toBe(true);
  });

  it('no cuenta un servicio ya pagado este mes y usa 30 como día de pago por defecto', () => {
    const f = buildForecast({ ...base, forecastSettings: undefined, transactions: [
      { type: 'expense', amount: 60000, description: 'Pago gas natural', date: '2026-12-02' }
    ] }, { referenceDate: ref });
    expect(f.payDays).toEqual([30]);
    expect(f.events.filter(e => e.label === 'Gas').map(e => e.dueDate)).toEqual(['2027-01-19']);
  });

  it('forecastToText resume meses, vencidos y recomendaciones', () => {
    const text = forecastToText(buildForecast(base, { referenceDate: ref }));
    expect(text).toContain('Pronóstico al 2026-12-12');
    expect(text).toContain('VENCIDO: SOAT');
    expect(text).toContain('Puedes gastar con tarjetas este ciclo');
  });
});

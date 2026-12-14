import { describe, it, expect } from 'vitest';
import {
  applyBatch,
  validateCandidate,
  buildTelegramSummary,
  buildTelegramFailure,
  escapeHtml,
  TELEGRAM_MAX_LENGTH
} from '../scripts/lib/emailSync.mjs';

const REF = new Date(2026, 11, 11, 10, 0);
let seq = 0;
const batchOpts = { referenceDate: REF, syncRunId: 'email-test', generateId: () => `gen-${++seq}` };

function state() {
  return {
    balance: 1000000,
    transactions: [{ id: 'old', type: 'expense', amount: 1, description: 'x', date: '2026-01-01', sourceEmailId: 'mail-0' }],
    cards: [{ name: 'Visa Bancolombia', balance: 0, cutoffDay: 15, paymentDay: 5, deferredPurchases: [] }],
    vehicleLoans: [{ name: 'Crédito Tracker', balance: 1000000 }],
    friends: []
  };
}

const valid = (overrides = {}) => ({
  type: 'expense',
  amount: '45.900',
  description: 'Supermercado Éxito',
  date: '2026-12-10',
  sourceEmailId: 'mail-1',
  ...overrides
});

describe('validateCandidate', () => {
  it.each([
    [null, 'invalid_payload'],
    [valid({ type: 'friend_lend' }), 'invalid_type'],
    [valid({ amount: '1.2.3' }), 'invalid_amount'],
    [valid({ sourceEmailId: '' }), 'missing_source_email_id'],
    [valid({ sourceEmailId: undefined }), 'missing_source_email_id'],
    [valid({ date: '2026-13-40' }), 'invalid_date'],
    [valid({ date: '10/12/2026' }), 'invalid_date'],
    [valid({ installments: 0 }), 'invalid_installments'],
    [valid({ installments: 'abc' }), 'invalid_installments'],
    [valid({ installments: 3, remainingInstallments: 4 }), 'invalid_remaining_installments'],
    [valid({ installments: 3, remainingInstallments: 'x' }), 'invalid_remaining_installments'],
    [valid({ type: 'card_payment', targetName: '' }), 'missing_target']
  ])('rechaza %j con %s', (candidate, reason) => {
    expect(validateCandidate(candidate)).toEqual({ ok: false, reason });
  });

  it('normaliza montos colombianos e ignora el id entrante', () => {
    const r = validateCandidate(valid({ id: 'old' }));
    expect(r.ok).toBe(true);
    expect(r.tx.amount).toBe(45900);
    expect(r.tx.id).toBeUndefined();
  });
});

describe('applyBatch', () => {
  it('agrega movimientos válidos con etiquetas de origen y corrida', () => {
    const { state: next, added, skipped } = applyBatch(state(), [valid()], batchOpts);
    expect(skipped).toEqual([]);
    expect(added).toHaveLength(1);
    expect(next.balance).toBe(1000000 - 45900);
    expect(next.transactions[0]).toMatchObject({ source: 'email', syncRunId: 'email-test', sourceEmailId: 'mail-1' });
    expect(next.transactions[0].id).not.toBe('old');
  });

  it('omite correos ya procesados, duplicados dentro del lote y tarjetas desconocidas', () => {
    const { added, skipped, state: next } = applyBatch(state(), [
      valid({ sourceEmailId: 'mail-0' }),
      valid(),
      valid(),
      valid({ sourceEmailId: 'mail-2', description: 'Netflix', amount: 38900, targetName: 'Visa *9999' })
    ], batchOpts);

    expect(added).toHaveLength(1);
    expect(skipped.map(s => s.reason)).toEqual(['skipped_email_id', 'skipped_email_id', 'unknown_target']);
    expect(skipped[2].targetName).toBe('Visa *9999');
    expect(next.cards).toHaveLength(1); // no se crean tarjetas fantasma
  });

  it('detecta duplicados por contenido aunque el sourceEmailId sea otro', () => {
    const { added, skipped } = applyBatch(state(), [valid(), valid({ sourceEmailId: 'mail-reenviado' })], batchOpts);
    expect(added).toHaveLength(1);
    expect(skipped[0].reason).toBe('skipped_duplicate');
  });

  it('resuelve T.Cred *9351 por last4 y detecta duplicado frente a movimiento con nombre canónico', () => {
    const initial = {
      ...state(),
      cards: [{ name: 'Visa Bancolombia', last4: '9351', balance: 0, cutoffDay: 15, paymentDay: 5, deferredPurchases: [] }],
      transactions: [{
        id: 'existing-1',
        type: 'expense',
        amount: 201800,
        description: 'MERCPAGO MERCADOLIBR',
        date: '2026-12-10',
        targetName: 'Visa Bancolombia'
      }]
    };

    const { added, skipped } = applyBatch(initial, [
      valid({
        sourceEmailId: 'mail-dup-9351',
        amount: 'COP201.800,00',
        description: 'MERCPAGO*MERCADOLIBR',
        date: '2026-12-10',
        targetName: 'T.Cred *9351'
      }),
      valid({
        sourceEmailId: 'mail-new-9351',
        amount: 85000,
        description: 'Farmatodo',
        date: '2026-12-11',
        targetName: '*9351'
      })
    ], batchOpts);

    expect(skipped).toHaveLength(1);
    expect(skipped[0].reason).toBe('skipped_duplicate');
    expect(added).toHaveLength(1);
    expect(added[0].targetName).toBe('Visa Bancolombia');
  });

  it('no muta el estado de entrada', () => {
    const s = state();
    const snapshot = structuredClone(s);
    applyBatch(s, [valid()], batchOpts);
    expect(s).toEqual(snapshot);
  });

  it('normaliza y conserva los items opcionales de factura/pedido', () => {
    const res = applyBatch(state(), [valid({
      sourceEmailId: 'msg-with-items',
      items: [
        { name: '  Shampoo   Anticaida  ', qty: 2, price: '30.000' },
        { name: '', qty: 1, price: 1000 },
        'Protector Solar'
      ]
    })], batchOpts);

    expect(res.added).toHaveLength(1);
    expect(res.state.transactions[0].items).toEqual([
      { name: 'Shampoo Anticaida', qty: 2, price: 30000 },
      { name: 'Protector Solar', qty: 1, price: 0 }
    ]);
  });
});

describe('mensajes de Telegram', () => {
  it('escapa el contenido de los correos', () => {
    expect(escapeHtml('a<b>&c')).toBe('a&lt;b&gt;&amp;c');
    const msg = buildTelegramSummary([{ type: 'expense', amount: 1000, description: 'PAGO_PSE *<script>', date: '2026-12-10', targetName: '' }], 0);
    expect(msg).toContain('PAGO_PSE *&lt;script&gt;');
    expect(msg).not.toContain('<script>');
  });

  it('respeta el límite de longitud de Telegram', () => {
    const many = Array.from({ length: 500 }, (_, i) => ({
      type: 'expense', amount: 1000 + i, description: `Compra larga número ${i} en comercio`, date: '2026-12-10', targetName: 'Visa Bancolombia'
    }));
    const msg = buildTelegramSummary(many, 123456, 3);
    expect(msg.length).toBeLessThanOrEqual(TELEGRAM_MAX_LENGTH);
    expect(msg).toMatch(/… y \d+ más/);
    expect(msg).toContain('Omitidos: 3');
  });

  it('mensaje de fallo escapado', () => {
    expect(buildTelegramFailure('412 <conflict>')).toContain('412 &lt;conflict&gt;');
  });
});

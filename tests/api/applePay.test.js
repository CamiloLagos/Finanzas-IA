import { describe, it, expect } from 'vitest';
import {
  inferCategoryFromMerchant,
  resolveApplePayCard,
  processApplePayPurchase
} from '../../api/src/lib/applePay.js';

describe('Apple Pay webhook (Shortcuts)', () => {
  const sampleState = () => ({
    balance: 2000000,
    transactions: [],
    cards: [
      { name: 'Visa LifeMiles', last4: '9351', balance: 500000, cutoffDay: 15, paymentDay: 30, deferredPurchases: [] },
      { name: 'Banco Falabella CMR', last4: '4421', balance: 100000, cutoffDay: 20, paymentDay: 5, deferredPurchases: [] }
    ],
    vehicleLoans: [],
    friends: [],
    annualPayments: []
  });

  it('infiere categoría automáticamente según el comercio colombiano', () => {
    expect(inferCategoryFromMerchant('Tienda D1 Palmira')).toBe('Alimentación');
    expect(inferCategoryFromMerchant('Crepes & Waffles')).toBe('Salidas');
    expect(inferCategoryFromMerchant('Juan Valdez Cafe')).toBe('Salidas');
    expect(inferCategoryFromMerchant('Farmatodo Colombia')).toBe('Salud');
    expect(inferCategoryFromMerchant('Uber Trip')).toBe('Transporte');
    expect(inferCategoryFromMerchant('Cinemark Pacific Mall')).toBe('Entretenimiento');
    expect(inferCategoryFromMerchant('Comercio X Desconocido')).toBe('Otros');
  });

  it('resuelve tarjeta por últimos 4 dígitos, nombre parcial o débito', () => {
    const cards = sampleState().cards;
    expect(resolveApplePayCard(cards, 'Bancolombia *9351').targetName).toBe('Visa LifeMiles');
    expect(resolveApplePayCard(cards, 'Falabella').targetName).toBe('Banco Falabella CMR');
    expect(resolveApplePayCard(cards, 'Cuenta Débito').targetName).toBe('');
  });

  it('registra una compra de Apple Pay y evita duplicados si se reenvía', () => {
    const state = sampleState();
    const first = processApplePayPurchase(state, {
      importe: '$ 35.000',
      comercio: 'Farmatodo',
      tarjeta: 'Visa LifeMiles'
    }, { now: new Date('2026-12-14T15:00:00-05:00') });

    expect(first.ok).toBe(true);
    expect(first.status).toBe('added');
    expect(first.transaction.amount).toBe(35000);
    expect(first.transaction.category).toBe('Salud');
    expect(first.transaction.targetName).toBe('Visa LifeMiles');
    expect(first.state.cards[0].balance).toBe(535000);

    // Reenviar la misma compra debe detectarse como duplicado
    const second = processApplePayPurchase(first.state, {
      amount: 35000,
      merchant: 'Farmatodo',
      card: 'Visa LifeMiles'
    }, { now: new Date('2026-12-14T15:01:00-05:00') });

    expect(second.ok).toBe(true);
    expect(second.status).toBe('duplicate');
  });
});

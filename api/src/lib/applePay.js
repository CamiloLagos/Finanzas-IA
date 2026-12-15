/**
 * Lógica pura para registrar compras enviadas desde Apple Pay (Atajos de iPhone).
 */
import { isDuplicateTransaction, normalizeText, parseColombianAmount } from '../shared/financialMath.js';
import { applyTransaction, findCardIndex } from '../shared/transactionEngine.js';

const CATEGORY_RULES = [
  {
    category: 'Salidas',
    keywords: [
      'restaurante', 'cafe', 'coffee', 'juan valdez', 'starbucks', 'tostao', 'crepes',
      'mcdonald', 'burger', 'kfc', 'subway', 'pizza', 'dominos', 'frisby', 'corral',
      'rappi', 'ifood', 'domicilio', 'almuerzo', 'cena', 'desayuno', 'heladeria', 'popsy',
      'bar', 'discoteca', 'licorera', 'gastrobar', 'parrilla', 'sushi', 'tacos', 'panaderia'
    ]
  },
  {
    category: 'Alimentación',
    keywords: [
      'd1', 'ara', 'exito', 'carulla', 'jumbo', 'olimpica', 'alkomprar', 'makro',
      'pricesmart', 'supermercado', 'mercado', 'fruver', 'carniceria'
    ]
  },
  {
    category: 'Transporte',
    keywords: [
      'uber', 'didi', 'cabify', 'indrive', 'taxi', 'terpel', 'primax', 'texaco', 'biomax', 'petrobras',
      'gasolina', 'estacion', 'peaje', 'parqueadero', 'parking', 'soat', 'transmilenio', 'mio', 'metro',
      'avianca', 'latam', 'wingo', 'jetsmart', 'aerolinea'
    ]
  },
  {
    category: 'Salud',
    keywords: [
      'farmatodo', 'cruz verde', 'locatel', 'drogueria', 'farmacia', 'la rebaja', 'pasteur',
      'clinica', 'hospital', 'laboratorio', 'odontologia', 'optica', 'eps', 'medicina', 'colsubsidio'
    ]
  },
  {
    category: 'Entretenimiento',
    keywords: [
      'cinemark', 'cine colombia', 'procinal', 'royal films', 'spotify', 'netflix', 'disney',
      'hbo', 'prime video', 'playstation', 'xbox', 'nintendo', 'steam', 'boleta', 'tuboleta', 'eticket',
      'bar', 'discoteca', 'licorera'
    ]
  },
  {
    category: 'Servicios',
    keywords: [
      'claro', 'movistar', 'tigo', 'etb', 'wom', 'emcali', 'celsia', 'epm', 'enel', 'gases de occidente',
      'acueducto', 'google play', 'google one', 'apple.com', 'icloud', 'openai', 'chatgpt', 'claude',
      'smart fit', 'bodytech'
    ]
  },
  {
    category: 'Compras',
    keywords: [
      'homecenter', 'alkosto', 'katronix', 'falabella', 'amazon', 'mercadolibre', 'mercado libre',
      'temu', 'zara', 'hm', 'pull', 'bershka', 'nike', 'adidas', 'decathlon', 'panamericana',
      'dollarcity', 'miniso', 'ikea', 'apple store', 'ishop', 'mac center'
    ]
  }
];

const DEBIT_KEYWORDS = ['debito', 'débito', 'ahorros', 'corriente', 'efectivo', 'cash', 'nequi', 'daviplata'];

export function inferCategoryFromMerchant(merchant = '') {
  const norm = normalizeText(merchant);
  if (!norm) return 'Otros';
  for (const rule of CATEGORY_RULES) {
    if (rule.keywords.some(kw => norm.includes(normalizeText(kw)))) {
      return rule.category;
    }
  }
  return 'Otros';
}

export function resolveApplePayCard(cards = [], rawCard = '') {
  const label = String(rawCard || '').trim();
  if (!label) return { targetName: '', unmatchedCard: false };

  const normLabel = normalizeText(label);
  if (DEBIT_KEYWORDS.some(kw => normLabel.includes(normalizeText(kw)))) {
    return { targetName: '', unmatchedCard: false };
  }

  const exactOrLast4 = findCardIndex(cards, label);
  if (exactOrLast4 !== -1) {
    return { targetName: cards[exactOrLast4].name, unmatchedCard: false };
  }

  // Coincidencia por subcadena (ej. "Bancolombia Visa" vs "Visa LifeMiles" o "Falabella" vs "Banco Falabella CMR")
  const partialMatches = [];
  (cards || []).forEach((c, idx) => {
    const cNorm = normalizeText(c?.name || '');
    if (cNorm && (cNorm.includes(normLabel) || normLabel.includes(cNorm))) {
      partialMatches.push(idx);
    }
  });
  if (partialMatches.length === 1) {
    return { targetName: cards[partialMatches[0]].name, unmatchedCard: false };
  }

  // Coincidencia por palabras clave de franquicia/banco si hay una sola tarjeta que coincide
  const tokens = label
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(t => t.length >= 4 && !['card', 'tarjeta', 'credito', 'banco', 'apple', 'wallet'].includes(t));

  if (tokens.length > 0) {
    const tokenMatches = [];
    (cards || []).forEach((c, idx) => {
      const cNorm = normalizeText(c?.name || '');
      if (tokens.some(t => cNorm.includes(t))) tokenMatches.push(idx);
    });
    if (tokenMatches.length === 1) {
      return { targetName: cards[tokenMatches[0]].name, unmatchedCard: false };
    }
  }

  return { targetName: '', unmatchedCard: true };
}

export function todayInTimeZone(timeZone = 'America/Bogota', now = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(now);
    const get = (t) => parts.find(p => p.type === t)?.value || '';
    return `${get('year')}-${get('month')}-${get('day')}`;
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/**
 * Normaliza el payload de Apple Shortcuts y aplica el gasto sobre el estado financiero.
 */
export function processApplePayPurchase(state, payload = {}, options = {}) {
  const { timeZone = 'America/Bogota', now = new Date(), generateId } = options;

  const rawAmount = payload.amount ?? payload.importe ?? payload.monto ?? payload.valor;
  const amount = parseColombianAmount(rawAmount);
  if (Number.isNaN(amount) || amount <= 0) {
    return { ok: false, statusCode: 400, error: 'Monto inválido o ausente.' };
  }

  const merchant = String(
    payload.merchant || payload.comercio || payload.name || payload.nombre || payload.description || 'Compra Apple Pay'
  ).trim().slice(0, 120);

  const rawCard = payload.card ?? payload.tarjeta ?? payload.cardName ?? '';
  const { targetName, unmatchedCard } = resolveApplePayCard(state.cards || [], rawCard);

  const date = (typeof payload.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(payload.date.trim()))
    ? payload.date.trim().slice(0, 10)
    : todayInTimeZone(timeZone, now);

  const category = (typeof payload.category === 'string' && payload.category.trim())
    ? payload.category.trim()
    : inferCategoryFromMerchant(merchant);

  const candidate = {
    type: 'expense',
    amount,
    date,
    description: merchant,
    category,
    targetName,
    installments: 1,
    interestRate: 0,
    source: 'apple_pay'
  };

  if (isDuplicateTransaction(candidate, state.transactions || [], state.cards || [])) {
    return {
      ok: true,
      status: 'duplicate',
      message: `Ya estaba registrado: ${merchant} ($${Math.round(amount).toLocaleString('es-CO')}).`,
      state
    };
  }

  const applied = applyTransaction(state, candidate, {
    createMissingTarget: false,
    referenceDate: now,
    generateId,
    defaultDescription: 'Compra Apple Pay'
  });

  if (!applied.ok) {
    return { ok: false, statusCode: 422, error: `No se pudo registrar (${applied.reason}).` };
  }

  const methodLabel = targetName || (unmatchedCard ? `Débito (tarjeta "${rawCard}" no reconocida)` : 'Débito');
  return {
    ok: true,
    status: 'added',
    state: applied.state,
    transaction: applied.transaction,
    unmatchedCard,
    message: `Registrado: $${Math.round(amount).toLocaleString('es-CO')} en ${merchant} (${methodLabel} · ${category}).`
  };
}

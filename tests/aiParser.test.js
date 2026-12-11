import { describe, it, expect, vi, afterEach } from 'vitest';
import { parseTransactionTextGemini, parseTransactionTextLocal, extractAmountFromText, GEMINI_MODELS, GEMINI_FAST_MODELS } from '../src/services/aiParser.js';

const geminiReply = (obj) => ({
  ok: true,
  status: 200,
  json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] })
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('callGeminiAPI (vía parseTransactionTextGemini)', () => {
  it('usa alias que se actualizan solos y no incluye modelos retirados', () => {
    expect(GEMINI_MODELS[0]).toBe('gemini-flash-latest');
    expect(GEMINI_FAST_MODELS[0]).toBe('gemini-flash-lite-latest');
    expect([...GEMINI_MODELS, ...GEMINI_FAST_MODELS].some(m => /gemini-(1\.5|2\.0|2\.5)/.test(m))).toBe(false);
  });

  it('pasa al siguiente modelo si uno fue retirado (404/410) y envía la clave en el encabezado', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 404 })
      .mockResolvedValueOnce({ ok: false, status: 410 })
      .mockResolvedValueOnce(geminiReply({ success: true, type: 'expense', amount: 15000, description: 'Almuerzo' }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await parseTransactionTextGemini('gasté 15000 en almuerzo', 'clave-secreta', { cards: [] });

    expect(result).toMatchObject({ success: true, amount: 15000 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const urls = fetchMock.mock.calls.map(([url]) => url);
    // Los mensajes cortos usan primero los modelos rápidos (Flash-Lite)
    expect(urls[0]).toContain(`/models/${GEMINI_FAST_MODELS[0]}:generateContent`);
    expect(urls[2]).toContain(`/models/${GEMINI_FAST_MODELS[2]}:generateContent`);
    expect(urls.every(u => !u.includes('clave-secreta'))).toBe(true);
    expect(fetchMock.mock.calls[0][1].headers['x-goog-api-key']).toBe('clave-secreta');
  });

  it('si ningún modelo responde, usa el parser local', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 404 }));

    const result = await parseTransactionTextGemini('gasté 15000 en almuerzo', 'clave', { cards: [] });
    expect(result.success).toBe(true);
    expect(result.amount).toBe(15000);
  });
});

describe('parser local: montos en lenguaje colombiano', () => {
  it.each([
    ['ayer compre unos tenis de 240 mil con la visa a 6 cuotas', 240000],
    ['gaste 15000 en almuerzo', 15000],
    ['pague 240.000 de luz', 240000],
    ['1,5 millones del arriendo', 1500000],
    ['compre algo por 1.5 millones', 1500000],
    ['2 palos de la moto', 2000000],
    ['50 lucas en mercado', 50000],
    ['30k en uber', 30000],
    ['$ 1.250.000,50 nomina', 1250000.5],
    ['gasto 12.500 en bus', 12500]
  ])('"%s" → %d', (text, expected) => {
    expect(extractAmountFromText(text)).toBe(expected);
  });

  it('"240 mil" ya no se registra como $240 (bug anterior)', () => {
    const r = parseTransactionTextLocal('Ayer compré unos tenis de 240 mil con la Visa a 6 cuotas', { cards: [] });
    expect(r.success).toBe(true);
    expect(r.amount).toBe(240000);
    expect(r.installments).toBe(6);
  });

  it('sin monto no registra nada', () => {
    expect(Number.isNaN(extractAmountFromText('hola como estas'))).toBe(true);
    expect(parseTransactionTextLocal('hola como estas', {}).success).toBe(false);
  });
});

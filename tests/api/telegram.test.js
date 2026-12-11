import { describe, it, expect, vi } from 'vitest';
import { handleTelegramUpdate, createParser, todayInTimeZone } from '../../api/src/lib/telegram.js';
import { getConfig } from '../../api/src/lib/config.js';

const CHAT = '555';
const config = getConfig({ TELEGRAM_ALLOWED_CHAT_IDS: `${CHAT}, 777`, APP_TIMEZONE: 'America/Bogota' });
// 12 dic 2026 02:30 UTC = 11 dic 2026 21:30 en Bogotá
const NOW = new Date(Date.UTC(2026, 11, 12, 2, 30));

function makeStore(initialState, { conflicts = 0 } = {}) {
  let state = structuredClone(initialState);
  let version = 1;
  let pendingConflicts = conflicts;
  return {
    get state() { return state; },
    load: vi.fn(async () => ({ found: !!state, state: structuredClone(state), etag: `v${version}` })),
    save: vi.fn(async (next, etag) => {
      if (pendingConflicts > 0) {
        pendingConflicts--;
        version++; // alguien más guardó
        return { success: false, conflict: true, error: '412' };
      }
      if (etag !== `v${version}`) return { success: false, conflict: true, error: '412' };
      state = structuredClone(next);
      version++;
      return { success: true, etag: `v${version}` };
    })
  };
}

const baseState = () => ({
  balance: 500000,
  transactions: [],
  cards: [{ name: 'Visa', balance: 0, cutoffDay: 15, paymentDay: 5, deferredPurchases: [] }],
  vehicleLoans: [],
  friends: []
});

const update = (text, chatId = CHAT, updateId = 1001) => ({
  update_id: updateId,
  message: { chat: { id: Number(chatId) }, from: { first_name: 'Camilo' }, text }
});

const okParse = vi.fn(async () => ({
  success: true, type: 'expense', amount: 15000, category: 'Alimentación',
  description: 'Almuerzo', targetName: '', installments: 1, interestRate: 0,
  replyMessage: 'Registré tu almuerzo <3'
}));

function deps(store, extra = {}) {
  return { config, store, reply: vi.fn(async () => true), parse: okParse, now: () => NOW, ...extra };
}

describe('handleTelegramUpdate', () => {
  it('registra el movimiento con la fecha local del hogar y responde con el saldo', async () => {
    const store = makeStore(baseState());
    const d = deps(store);
    const out = await handleTelegramUpdate(update('gasté 15000 en almuerzo'), d);

    expect(out.action).toBe('registered');
    expect(store.state.balance).toBe(485000);
    const tx = store.state.transactions[0];
    expect(tx).toMatchObject({ date: '2026-12-11', source: 'telegram', sourceTelegramUpdateId: 1001, registeredBy: 'Camilo' });
    const [chatId, text] = d.reply.mock.calls[0];
    expect(chatId).toBe(CHAT);
    expect(text).toContain('Registré tu almuerzo &lt;3'); // HTML escapado
    expect(text).toContain('485.000');
  });

  it('rechaza chats no autorizados sin tocar los datos', async () => {
    const store = makeStore(baseState());
    const d = deps(store);
    const out = await handleTelegramUpdate(update('gasté 1000', '999'), d);
    expect(out.action).toBe('unauthorized');
    expect(store.load).not.toHaveBeenCalled();
    expect(d.reply.mock.calls[0][1]).toContain('999');
  });

  it('no registra dos veces el mismo update (reintento de Telegram)', async () => {
    const store = makeStore(baseState());
    await handleTelegramUpdate(update('gasté 15000'), deps(store));
    const out = await handleTelegramUpdate(update('gasté 15000'), deps(store));
    expect(out.action).toBe('duplicate');
    expect(store.state.transactions).toHaveLength(1);
  });

  it('reintenta ante un conflicto 412 recargando el estado', async () => {
    const store = makeStore(baseState(), { conflicts: 1 });
    const parse = vi.fn(okParse);
    const out = await handleTelegramUpdate(update('gasté 15000'), deps(store, { parse }));
    expect(out).toMatchObject({ action: 'registered', attempts: 2 });
    expect(store.load).toHaveBeenCalledTimes(2);
    expect(parse).toHaveBeenCalledTimes(1); // Gemini se consulta una sola vez
  });

  it('avisa si no entiende el mensaje', async () => {
    const store = makeStore(baseState());
    const d = deps(store, { parse: async () => ({ success: false }) });
    const out = await handleTelegramUpdate(update('hola'), d);
    expect(out.action).toBe('parse_failed');
    expect(store.save).not.toHaveBeenCalled();
    expect(d.reply).toHaveBeenCalledOnce();
  });

  it('/saldo responde saldo y deudas sin registrar nada', async () => {
    const state = baseState();
    state.cards[0].balance = 120000;
    const store = makeStore(state);
    const d = deps(store);
    const out = await handleTelegramUpdate(update('/saldo'), d);
    expect(out.action).toBe('balance');
    expect(d.reply.mock.calls[0][1]).toContain('Visa');
    expect(store.save).not.toHaveBeenCalled();
  });

  it('ignora actualizaciones sin texto', async () => {
    const out = await handleTelegramUpdate({ update_id: 1, message: { chat: { id: 555 }, photo: [] } }, deps(makeStore(baseState())));
    expect(out.action).toBe('ignored');
  });
});

describe('createParser', () => {
  it('usa el parser local si Gemini tarda demasiado', async () => {
    const parse = createParser({
      geminiApiKey: 'x',
      parseTransactionTextGemini: () => new Promise(() => {}),
      parseTransactionTextLocal: () => ({ success: true, source: 'local' }),
      timeoutMs: 20
    });
    expect(await parse('gasté 1000', {})).toEqual({ success: true, source: 'local' });
  });

  it('usa el parser local si no hay clave de Gemini', async () => {
    const gemini = vi.fn();
    const parse = createParser({ geminiApiKey: '', parseTransactionTextGemini: gemini, parseTransactionTextLocal: () => ({ success: true }) });
    await parse('x', {});
    expect(gemini).not.toHaveBeenCalled();
  });
});

describe('todayInTimeZone', () => {
  it('usa la fecha de Bogotá aunque en UTC ya sea el día siguiente', () => {
    expect(todayInTimeZone('America/Bogota', NOW)).toBe('2026-12-11');
  });
});

/**
 * POST /api/telegram/webhook — Telegram envía aquí cada mensaje del bot (configurar con
 * `npm run telegram:webhook -- --set https://<tu-app>`). Ruta pública, protegida con el
 * encabezado X-Telegram-Bot-Api-Secret-Token y la lista de chats autorizados.
 */
import { app } from '@azure/functions';
import { getConfig } from '../lib/config.js';
import { safeEqual } from '../lib/auth.js';
import { createStateStore } from '../lib/stateStore.js';
import { createParser, handleTelegramUpdate, sendTelegramMessage } from '../lib/telegram.js';
import { parseTransactionTextGemini, parseTransactionTextLocal } from '../shared/aiParser.js';

app.http('telegramWebhook', {
  methods: ['POST'],
  route: 'telegram/webhook',
  authLevel: 'anonymous',
  handler: async (request, context) => {
    const config = getConfig();

    if (!config.telegramBotToken || !config.telegramWebhookSecret) {
      context.error('Webhook de Telegram sin TELEGRAM_BOT_TOKEN o TELEGRAM_WEBHOOK_SECRET.');
      return { status: 503 };
    }
    if (!safeEqual(request.headers.get('x-telegram-bot-api-secret-token'), config.telegramWebhookSecret)) {
      return { status: 401 };
    }

    let update;
    try {
      update = await request.json();
    } catch {
      return { status: 200 }; // nada que procesar; 200 para que Telegram no reintente
    }

    const reply = (chatId, text) => sendTelegramMessage(config.telegramBotToken, chatId, text);

    try {
      const outcome = await handleTelegramUpdate(update, {
        config,
        store: createStateStore(config),
        reply,
        parse: createParser({
          geminiApiKey: config.geminiApiKey,
          parseTransactionTextGemini,
          parseTransactionTextLocal
        })
      });
      context.log(`Telegram update ${update?.update_id}: ${outcome.action}`);
    } catch (err) {
      context.error(`Error procesando update ${update?.update_id}:`, err);
      const chatId = update?.message?.chat?.id;
      if (chatId !== undefined && config.allowedChatIds.has(String(chatId))) {
        await reply(String(chatId), '⚠️ Ocurrió un error interno registrando el movimiento. Intenta de nuevo en un momento.');
      }
    }

    // Siempre 200: si respondemos error, Telegram reintenta y podría duplicar mensajes.
    return { status: 200 };
  }
});

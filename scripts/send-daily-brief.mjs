/**
 * Envía la alerta diaria de las 8:00 AM por Web Push a la PWA (con respaldo opcional en Telegram
 * si aún no hay dispositivos PWA suscritos).
 *
 * Uso:
 *   node scripts/send-daily-brief.mjs --dry-run
 *   node scripts/send-daily-brief.mjs --send
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadStateFromCosmos } from '../src/services/cosmosSync.js';
import { sendTelegramMessage } from '../src/services/telegramBot.js';
import { buildDailyBriefNotification } from '../src/utils/insights.js';
import { sendWebPushToAll } from './lib/pushSender.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENV_LOCAL_PATH = path.join(ROOT_DIR, '.env.local');

function loadLocalEnv() {
  if (fs.existsSync(ENV_LOCAL_PATH)) {
    process.loadEnvFile(ENV_LOCAL_PATH);
  }
}

async function main() {
  loadLocalEnv();
  const mode = process.argv[2] || '--dry-run';
  if (!['--dry-run', '--send'].includes(mode)) {
    console.error('Uso: node scripts/send-daily-brief.mjs [--dry-run | --send]');
    process.exitCode = 1;
    return;
  }

  const cosmos = {
    endpoint: process.env.COSMOS_ENDPOINT || '',
    key: process.env.COSMOS_KEY || '',
    userId: process.env.COSMOS_USERID || 'hogar-lagos'
  };

  const loaded = await loadStateFromCosmos(cosmos.endpoint, cosmos.key, cosmos.userId);
  if (!loaded.success) {
    console.error(JSON.stringify({ error: loaded.error || 'No se pudo cargar Cosmos DB' }));
    process.exitCode = 1;
    return;
  }

  const brief = buildDailyBriefNotification(loaded.state, new Date());

  if (mode === '--dry-run') {
    console.log(JSON.stringify(brief, null, 2));
    return;
  }

  const pushResult = await sendWebPushToAll({
    cosmos,
    title: brief.title,
    body: brief.body,
    url: '/',
    tag: 'finai-daily-brief'
  });

  // Si todavía no hay dispositivos PWA suscritos, avisar por Telegram como respaldo
  let telegramFallbackSent = false;
  if (pushResult.sent === 0) {
    const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
    const chatId = (process.env.TELEGRAM_CHAT_ID || '').trim();
    if (token && chatId) {
      telegramFallbackSent = Boolean(
        await sendTelegramMessage(token, chatId, `☀️ <b>${brief.title}</b>\n${brief.body}`, { parseMode: 'HTML' })
      );
    }
  }

  console.log(JSON.stringify({ mode: 'send', brief, pushResult, telegramFallbackSent }, null, 2));
}

await main();

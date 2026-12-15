/**
 * Genera y envía por Telegram el resumen financiero semanal de FinAI.
 *
 * Uso:
 *   node scripts/send-weekly-summary.mjs --dry-run
 *   node scripts/send-weekly-summary.mjs --send
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadStateFromCosmos } from '../src/services/cosmosSync.js';
import { sendTelegramMessage } from '../src/services/telegramBot.js';
import { buildWeeklyTelegramSummary } from '../src/utils/insights.js';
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
    console.error('Uso: node scripts/send-weekly-summary.mjs [--dry-run | --send]');
    process.exitCode = 1;
    return;
  }

  const endpoint = process.env.COSMOS_ENDPOINT || '';
  const key = process.env.COSMOS_KEY || '';
  const userId = process.env.COSMOS_USERID || 'hogar-lagos';

  const loaded = await loadStateFromCosmos(endpoint, key, userId);
  if (!loaded.success) {
    console.error(JSON.stringify({ error: loaded.error || 'No se pudo cargar Cosmos DB' }));
    process.exitCode = 1;
    return;
  }

  const message = buildWeeklyTelegramSummary(loaded.state, new Date());

  if (mode === '--dry-run') {
    console.log(message);
    return;
  }

  const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = (process.env.TELEGRAM_CHAT_ID || '').trim();
  if (!token || !chatId) {
    console.error(JSON.stringify({ error: 'TELEGRAM_BOT_TOKEN o TELEGRAM_CHAT_ID no configurados.' }));
    process.exitCode = 1;
    return;
  }

  const sent = await sendTelegramMessage(token, chatId, message, { parseMode: 'HTML' });
  const plainBody = message.replace(/<[^>]+>/g, '').replace(/\n+/g, ' ').slice(0, 220);
  const pushResult = await sendWebPushToAll({
    cosmos: { endpoint, key, userId },
    title: 'FinAI · Resumen semanal listo',
    body: plainBody,
    url: '/',
    tag: 'finai-weekly'
  });
  console.log(JSON.stringify({ mode: 'send', telegramSent: Boolean(sent), pushResult }));
  if (!sent && pushResult.sent === 0) {
    process.exitCode = 1;
  }
}

await main();

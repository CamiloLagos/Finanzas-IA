/**
 * Sincroniza movimientos detectados en correos bancarios con el estado de FinAI en Cosmos DB.
 *
 * Uso:
 *   npm run sync:email -- --inspect
 *   npm run sync:email -- --dry-run <archivo.json>
 *   npm run sync:email -- --apply   <archivo.json>
 *
 * El JSON es un arreglo de candidatos (o { transactions: [...] }) con:
 *   type ('expense' | 'income' | 'card_payment' | 'loan_payment'), amount (número o "150.000"),
 *   sourceEmailId (obligatorio), date ('YYYY-MM-DD'), description, category, targetName,
 *   installments, remainingInstallments, interestRate.
 *
 * Las tarjetas/créditos deben existir ya en FinAI: si targetName no coincide se omite con 'unknown_target'.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadStateFromCosmos, saveStateToCosmos } from '../src/services/cosmosSync.js';
import { sendTelegramMessage } from '../src/services/telegramBot.js';
import { detectBudgetAlerts } from '../src/utils/insights.js';
import { applyBatch, buildTelegramFailure, buildTelegramSummary, formatCOP } from './lib/emailSync.mjs';
import { sendWebPushToAll } from './lib/pushSender.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENV_LOCAL_PATH = path.join(ROOT_DIR, '.env.local');
const MAX_RETRIES = 3;
const USAGE = 'Uso: node scripts/sync-email-transactions.mjs [--inspect | --dry-run <json> | --apply <json>]';

function loadLocalEnv() {
  // Las variables ya definidas en el entorno tienen prioridad sobre .env.local.
  if (fs.existsSync(ENV_LOCAL_PATH)) {
    process.loadEnvFile(ENV_LOCAL_PATH);
  }
}

function getTelegramConfig() {
  const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = (process.env.TELEGRAM_CHAT_ID || '').trim();
  return token && chatId ? { token, chatId } : null;
}

async function sendTelegram(text) {
  const config = getTelegramConfig();
  if (!config) return false;
  return sendTelegramMessage(config.token, config.chatId, text, { parseMode: 'HTML' });
}

function buildInspectSummary(state) {
  const existingSourceEmailIds = [...new Set(
    (state.transactions || []).map(t => t.sourceEmailId).filter(Boolean)
  )];

  return {
    balance: state.balance || 0,
    cards: (state.cards || []).map(c => ({
      name: c.name,
      last4: c.last4 || '',
      balance: c.balance || 0,
      cutoffDay: c.cutoffDay || 15,
      paymentDay: c.paymentDay || 30,
      deferredPurchasesCount: (c.deferredPurchases || []).length
    })),
    vehicleLoans: (state.vehicleLoans || []).map(v => ({
      name: v.name,
      balance: v.balance || 0
    })),
    existingSourceEmailIds,
    recentTransactions: (state.transactions || []).slice(0, 15).map(t => ({
      date: t.date,
      type: t.type,
      amount: t.amount,
      description: t.description,
      targetName: t.targetName || '',
      source: t.source || 'manual'
    }))
  };
}

function readCandidates(jsonPath) {
  if (!jsonPath || !fs.existsSync(jsonPath)) {
    throw new Error(`Archivo JSON no encontrado: ${jsonPath || '(vacío)'}`);
  }
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  } catch (err) {
    throw new Error(`JSON inválido en ${jsonPath}: ${err.message}`);
  }
  const candidates = Array.isArray(raw) ? raw : raw?.transactions;
  if (!Array.isArray(candidates)) {
    throw new Error('El JSON debe contener un arreglo de transacciones.');
  }
  return candidates;
}

async function loadState(cosmos) {
  const result = await loadStateFromCosmos(cosmos.endpoint, cosmos.key, cosmos.userId);
  if (!result.success) {
    throw new Error(result.error || 'No se pudo cargar el estado de Cosmos DB');
  }
  return result;
}

async function runApply(cosmos, candidates, syncRunId) {
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    const loaded = await loadState(cosmos);
    const { state, added, skipped } = applyBatch(structuredClone(loaded.state), candidates, { syncRunId });

    if (added.length === 0) {
      return { mode: 'apply', syncRunId, added, skipped, savedToCosmos: false, telegramSent: false, newBalance: state.balance };
    }

    const saved = await saveStateToCosmos(cosmos.endpoint, cosmos.key, cosmos.userId, state, { etag: loaded.etag });
    if (saved.success) {
      const budgetAlerts = detectBudgetAlerts(loaded.state, state);
      const telegramSent = await sendTelegram(buildTelegramSummary(added, state.balance, skipped.length, budgetAlerts));
      const pushTitle = budgetAlerts.length > 0
        ? `Alerta de presupuesto · ${budgetAlerts[0].category} (${budgetAlerts[0].percent}%)`
        : `FinAI · ${added.length} movimiento(s) nuevos`;
      const pushBody = added.slice(0, 2).map(tx => `${tx.description} (${formatCOP(tx.amount)})`).join(' · ') +
        ` · Saldo: ${formatCOP(state.balance)}`;
      const pushResult = await sendWebPushToAll({ cosmos, title: pushTitle, body: pushBody, url: '/', tag: 'finai-email-sync' });
      return { mode: 'apply', syncRunId, added, skipped, budgetAlerts, savedToCosmos: true, telegramSent, pushResult, newBalance: state.balance, attempts: attempt };
    }

    if (!saved.conflict || attempt === MAX_RETRIES) {
      throw new Error(saved.error || 'Error guardando en Cosmos DB');
    }
  }
  throw new Error('No se pudo guardar en Cosmos DB tras varios reintentos por conflicto.');
}

async function main() {
  loadLocalEnv();

  const cosmos = {
    endpoint: process.env.COSMOS_ENDPOINT || '',
    key: process.env.COSMOS_KEY || '',
    userId: process.env.COSMOS_USERID || 'hogar-lagos'
  };

  const [mode, jsonPath] = process.argv.slice(2);
  if (!['--inspect', '--dry-run', '--apply'].includes(mode)) {
    console.error(USAGE);
    process.exitCode = 1;
    return;
  }

  try {
    if (mode === '--inspect') {
      const loaded = await loadState(cosmos);
      console.log(JSON.stringify(buildInspectSummary(loaded.state), null, 2));
      return;
    }

    const candidates = readCandidates(jsonPath);
    const syncRunId = `email-${new Date().toISOString()}`;

    if (mode === '--dry-run') {
      const loaded = await loadState(cosmos);
      const { state, added, skipped } = applyBatch(structuredClone(loaded.state), candidates, { syncRunId });
      console.log(JSON.stringify({ mode: 'dry-run', added, skipped, newBalance: state.balance }, null, 2));
      return;
    }

    console.log(JSON.stringify(await runApply(cosmos, candidates, syncRunId), null, 2));
  } catch (err) {
    const message = err?.message || 'Error inesperado';
    console.error(JSON.stringify({ error: message }));
    // En --apply el job corre desatendido: avisar del fallo por Telegram.
    if (mode === '--apply') {
      await sendTelegram(buildTelegramFailure(message));
    }
    process.exitCode = 1;
  }
}

await main();

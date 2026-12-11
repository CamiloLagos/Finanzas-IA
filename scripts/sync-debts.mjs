/**
 * Crea o actualiza tarjetas de crédito y créditos de vehículo en Azure Cosmos DB
 * a partir de un JSON estructurado (p. ej. extraído de extractos bancarios).
 *
 * Uso:
 *   npm run sync:debts -- --dry-run <archivo.json>
 *   npm run sync:debts -- --apply   <archivo.json>
 *
 * Formato JSON:
 * {
 *   "cards": [
 *     { "name": "Banco Falabella", "last4": "1234", "limit": 5000000, "balance": 850000, "cutoffDay": 15, "paymentDay": 5, "deferredPurchases": [...] }
 *   ],
 *   "vehicleLoans": [
 *     { "name": "Crédito Vehículo Banco de Occidente", "totalAmount": 40000000, "balance": 28500000, "monthlyPayment": 950000, "interestRate": 14.5 }
 *   ]
 * }
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadStateFromCosmos, saveStateToCosmos } from '../src/services/cosmosSync.js';
import { upsertCardInList, upsertVehicleLoanInList } from '../src/utils/transactionEngine.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENV_LOCAL_PATH = path.join(ROOT_DIR, '.env.local');
const MAX_RETRIES = 3;
const USAGE = 'Uso: node scripts/sync-debts.mjs [--dry-run <json> | --apply <json>]';

function loadLocalEnv() {
  if (fs.existsSync(ENV_LOCAL_PATH)) {
    process.loadEnvFile(ENV_LOCAL_PATH);
  }
}

function readDebtsPayload(jsonPath) {
  if (!jsonPath || !fs.existsSync(jsonPath)) {
    throw new Error(`Archivo JSON no encontrado: ${jsonPath || '(vacío)'}`);
  }
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  } catch (err) {
    throw new Error(`JSON inválido en ${jsonPath}: ${err.message}`);
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('El JSON debe ser un objeto con "cards" y/o "vehicleLoans".');
  }
  const cards = Array.isArray(raw.cards) ? raw.cards : [];
  const vehicleLoans = Array.isArray(raw.vehicleLoans) ? raw.vehicleLoans : [];
  if (cards.length === 0 && vehicleLoans.length === 0) {
    throw new Error('El JSON debe incluir al menos una tarjeta en "cards" o un crédito en "vehicleLoans".');
  }
  return { cards, vehicleLoans };
}

function applyDebtsUpsert(state, payload) {
  let nextCards = [...(state.cards || [])];
  let nextLoans = [...(state.vehicleLoans || [])];
  const cardResults = [];
  const loanResults = [];

  for (const incomingCard of payload.cards) {
    const res = upsertCardInList(nextCards, incomingCard);
    nextCards = res.cards;
    cardResults.push({
      action: res.action,
      name: res.card.name,
      last4: res.card.last4 || '',
      balance: res.card.balance,
      deferredPurchasesCount: (res.card.deferredPurchases || []).length
    });
  }

  for (const incomingLoan of payload.vehicleLoans) {
    const res = upsertVehicleLoanInList(nextLoans, incomingLoan);
    nextLoans = res.vehicleLoans;
    loanResults.push({
      action: res.action,
      name: res.loan.name,
      balance: res.loan.balance,
      monthlyPayment: res.loan.monthlyPayment
    });
  }

  return {
    nextState: {
      ...state,
      cards: nextCards,
      vehicleLoans: nextLoans
    },
    cardResults,
    loanResults
  };
}

async function main() {
  loadLocalEnv();

  const cosmos = {
    endpoint: process.env.COSMOS_ENDPOINT || '',
    key: process.env.COSMOS_KEY || '',
    userId: process.env.COSMOS_USERID || 'hogar-lagos'
  };

  const [mode, jsonPath] = process.argv.slice(2);
  if (!['--dry-run', '--apply'].includes(mode)) {
    console.error(USAGE);
    process.exitCode = 1;
    return;
  }

  try {
    const payload = readDebtsPayload(jsonPath);

    if (mode === '--dry-run') {
      const loaded = await loadStateFromCosmos(cosmos.endpoint, cosmos.key, cosmos.userId);
      if (!loaded.success) {
        throw new Error(loaded.error || 'No se pudo cargar el estado de Cosmos DB');
      }
      const { cardResults, loanResults } = applyDebtsUpsert(structuredClone(loaded.state), payload);
      console.log(JSON.stringify({ mode: 'dry-run', cards: cardResults, vehicleLoans: loanResults }, null, 2));
      return;
    }

    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      const loaded = await loadStateFromCosmos(cosmos.endpoint, cosmos.key, cosmos.userId);
      if (!loaded.success) {
        throw new Error(loaded.error || 'No se pudo cargar el estado de Cosmos DB');
      }
      const { nextState, cardResults, loanResults } = applyDebtsUpsert(structuredClone(loaded.state), payload);
      const saved = await saveStateToCosmos(cosmos.endpoint, cosmos.key, cosmos.userId, nextState, { etag: loaded.etag });
      if (saved.success) {
        console.log(JSON.stringify({
          mode: 'apply',
          savedToCosmos: true,
          attempts: attempt,
          cards: cardResults,
          vehicleLoans: loanResults
        }, null, 2));
        return;
      }
      if (!saved.conflict || attempt === MAX_RETRIES) {
        throw new Error(saved.error || 'Error guardando en Cosmos DB');
      }
    }
  } catch (err) {
    console.error(JSON.stringify({ error: err?.message || 'Error inesperado' }));
    process.exitCode = 1;
  }
}

await main();

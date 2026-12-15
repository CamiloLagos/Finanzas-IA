/**
 * Almacenamiento dedicado en Cosmos DB para suscripciones Web Push de la PWA.
 * Usa un documento separado (`id: "${userId}:push"`, misma partitionKey `userId`)
 * para evitar conflictos de concurrencia con el autoguardado del estado financiero.
 */
import { CosmosClient } from '@azure/cosmos';

const DATABASE_ID = 'finanzas-db';
const CONTAINER_ID = 'financial-state';
const MAX_SUBSCRIPTIONS = 12;

function getContainer(endpoint, key) {
  if (!endpoint || !key) return null;
  const client = new CosmosClient({
    endpoint: endpoint.trim(),
    key: key.trim(),
    connectionPolicy: { enableEndpointDiscovery: false }
  });
  return client.database(DATABASE_ID).container(CONTAINER_ID);
}

function pushDocId(userId) {
  return `${userId}:push`;
}

export function isValidPushSubscription(sub) {
  return Boolean(
    sub &&
    typeof sub === 'object' &&
    typeof sub.endpoint === 'string' &&
    sub.endpoint.startsWith('https://') &&
    sub.keys &&
    typeof sub.keys.p256dh === 'string' &&
    typeof sub.keys.auth === 'string' &&
    sub.keys.p256dh.length > 10 &&
    sub.keys.auth.length > 5
  );
}

export async function loadPushSubscriptions(endpoint, key, userId) {
  const container = getContainer(endpoint, key);
  if (!container) return [];
  try {
    const { resource } = await container.item(pushDocId(userId), userId).read();
    return Array.isArray(resource?.subscriptions) ? resource.subscriptions : [];
  } catch (err) {
    if (err?.code === 404 || err?.statusCode === 404) return [];
    throw err;
  }
}

export async function savePushSubscriptions(endpoint, key, userId, subscriptions) {
  const container = getContainer(endpoint, key);
  if (!container) throw new Error('Credenciales de Cosmos DB incompletas.');
  const clean = (Array.isArray(subscriptions) ? subscriptions : []).slice(-MAX_SUBSCRIPTIONS);
  const doc = {
    id: pushDocId(userId),
    userId,
    type: 'push_subscriptions',
    subscriptions: clean,
    updatedAt: new Date().toISOString()
  };
  await container.items.upsert(doc);
  return clean;
}

export async function upsertPushSubscription(endpoint, key, userId, subscription, deviceLabel = '') {
  if (!isValidPushSubscription(subscription)) {
    throw new Error('Suscripción push inválida.');
  }
  const existing = await loadPushSubscriptions(endpoint, key, userId);
  const filtered = existing.filter(s => s && s.endpoint !== subscription.endpoint);
  filtered.push({
    endpoint: subscription.endpoint,
    keys: {
      p256dh: subscription.keys.p256dh,
      auth: subscription.keys.auth
    },
    deviceLabel: String(deviceLabel || '').slice(0, 80),
    updatedAt: new Date().toISOString()
  });
  return savePushSubscriptions(endpoint, key, userId, filtered);
}

export async function removePushSubscription(endpoint, key, userId, subEndpoint) {
  const existing = await loadPushSubscriptions(endpoint, key, userId);
  const filtered = existing.filter(s => s && s.endpoint !== subEndpoint);
  return savePushSubscriptions(endpoint, key, userId, filtered);
}

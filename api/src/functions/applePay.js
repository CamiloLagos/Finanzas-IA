/**
 * POST /api/apple-pay — Registra compras en tiempo real desde la automatización "Transacción"
 * de Atajos de Apple (iOS 17+ Wallet / Apple Pay).
 *
 * Protegido mediante WIDGET_TOKEN enviado en `Authorization: Bearer <token>`,
 * `x-widget-token` o `x-finai-token`.
 */
import { createRequire } from 'node:module';
import { app } from '@azure/functions';
import { getConfig } from '../lib/config.js';
import { safeEqual } from '../lib/auth.js';
import { createStateStore } from '../lib/stateStore.js';
import { processApplePayPurchase } from '../lib/applePay.js';
import { detectBudgetAlerts } from '../shared/insights.js';
import { loadPushSubscriptions, savePushSubscriptions } from '../shared/pushStore.js';

const webpush = createRequire(import.meta.url)('web-push');
const MAX_RETRIES = 3;

function json(status, body) {
  return { status, jsonBody: body, headers: { 'Cache-Control': 'no-store' } };
}

function extractToken(request) {
  // Leer primero encabezados propios y query (Azure Static Web Apps inyecta su propio
  // encabezado Authorization interno hacia las Functions administradas).
  const custom = (
    request.headers.get('x-finai-token') ||
    request.headers.get('x-widget-token') ||
    request.query?.get?.('token') ||
    ''
  ).trim();
  if (custom) return custom;

  const auth = request.headers.get('authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

async function notifyBudgetAlertsIfAny(config, budgetAlerts) {
  if (!budgetAlerts.length || !config.vapidPublicKey || !config.vapidPrivateKey) return 0;
  try {
    const subs = await loadPushSubscriptions(config.cosmosEndpoint, config.cosmosKey, config.householdId);
    if (!subs.length) return 0;
    webpush.setVapidDetails(config.vapidSubject, config.vapidPublicKey, config.vapidPrivateKey);
    const first = budgetAlerts[0];
    const payload = JSON.stringify({
      title: `Alerta de presupuesto · ${first.category} (${first.percent}%)`,
      body: `Llevas $${Math.round(first.spent).toLocaleString('es-CO')} de $${Math.round(first.limit).toLocaleString('es-CO')} este mes.`,
      url: '/',
      tag: 'finai-budget-alert'
    });
    let sent = 0;
    const expired = new Set();
    for (const sub of subs) {
      try {
        await webpush.sendNotification(sub, payload);
        sent += 1;
      } catch (err) {
        if (err?.statusCode === 404 || err?.statusCode === 410) expired.add(sub.endpoint);
      }
    }
    if (expired.size > 0) {
      await savePushSubscriptions(
        config.cosmosEndpoint,
        config.cosmosKey,
        config.householdId,
        subs.filter(s => !expired.has(s.endpoint))
      );
    }
    return sent;
  } catch {
    return 0;
  }
}

app.http('applePay', {
  methods: ['POST'],
  route: 'apple-pay',
  authLevel: 'anonymous',
  handler: async (request, context) => {
    const config = getConfig();

    if (!config.widgetToken) {
      return json(503, { error: 'Token no configurado en el servidor (falta WIDGET_TOKEN).' });
    }
    if (!config.cosmosEndpoint || !config.cosmosKey) {
      return json(500, { error: 'La API no tiene configurado Cosmos DB.' });
    }

    const provided = extractToken(request);
    if (!safeEqual(provided, config.widgetToken)) {
      return json(401, { error: 'Token inválido o ausente.' });
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return json(400, { error: 'JSON inválido.' });
    }

    const store = createStateStore(config);

    try {
      for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
        const loaded = await store.load();
        const result = processApplePayPurchase(structuredClone(loaded.state || {}), body, {
          timeZone: config.timeZone
        });

        if (!result.ok) {
          return json(result.statusCode || 400, { error: result.error });
        }

        if (result.status === 'duplicate') {
          return json(200, { ok: true, status: 'duplicate', message: result.message });
        }

        const saved = await store.save(result.state, loaded.etag);
        if (saved.success) {
          const budgetAlerts = detectBudgetAlerts(loaded.state || {}, result.state);
          await notifyBudgetAlertsIfAny(config, budgetAlerts);
          return json(200, {
            ok: true,
            status: 'added',
            message: result.message,
            transaction: {
              id: result.transaction.id,
              amount: result.transaction.amount,
              description: result.transaction.description,
              category: result.transaction.category,
              targetName: result.transaction.targetName,
              date: result.transaction.date
            },
            newBalance: result.state.balance,
            budgetAlerts
          });
        }

        if (!saved.conflict || attempt === MAX_RETRIES) {
          return json(502, { error: saved.error || 'No se pudo guardar en Cosmos DB.' });
        }
      }
      return json(502, { error: 'Conflicto persistente al guardar en Cosmos DB.' });
    } catch (err) {
      context.error('Error en /api/apple-pay:', err);
      return json(500, { error: 'Error interno registrando compra de Apple Pay.' });
    }
  }
});

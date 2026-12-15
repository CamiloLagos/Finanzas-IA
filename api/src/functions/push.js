/**
 * GET    /api/push  → { enabled, publicKey, count }
 * POST   /api/push  ← { subscription, deviceLabel }  |  { action: 'test', endpoint? }
 * DELETE /api/push  ← { endpoint }
 *
 * Requiere sesión iniciada con el rol configurado (ALLOWED_ROLE, por defecto "familia").
 */
import { createRequire } from 'node:module';
import { app } from '@azure/functions';
import { getConfig } from '../lib/config.js';
import { getClientPrincipal, hasRole } from '../lib/auth.js';
import {
  isValidPushSubscription,
  loadPushSubscriptions,
  removePushSubscription,
  savePushSubscriptions,
  upsertPushSubscription
} from '../shared/pushStore.js';

const webpush = createRequire(import.meta.url)('web-push');

function json(status, body) {
  return { status, jsonBody: body, headers: { 'Cache-Control': 'no-store' } };
}

app.http('push', {
  methods: ['GET', 'POST', 'DELETE'],
  route: 'push',
  authLevel: 'anonymous',
  handler: async (request, context) => {
    const config = getConfig();
    const principal = getClientPrincipal(request.headers);
    if (!hasRole(principal, config.allowedRole)) {
      return json(principal ? 403 : 401, { error: 'No autorizado' });
    }
    if (!config.cosmosEndpoint || !config.cosmosKey) {
      return json(500, { error: 'La API no tiene configurado Cosmos DB.' });
    }

    const enabled = Boolean(config.vapidPublicKey && config.vapidPrivateKey);

    try {
      if (request.method === 'GET') {
        const subs = await loadPushSubscriptions(config.cosmosEndpoint, config.cosmosKey, config.householdId);
        return json(200, {
          enabled,
          publicKey: enabled ? config.vapidPublicKey : '',
          count: subs.length
        });
      }

      let body;
      try {
        body = await request.json();
      } catch {
        return json(400, { error: 'JSON inválido' });
      }

      if (request.method === 'DELETE') {
        if (!body?.endpoint) return json(400, { error: 'Falta el endpoint de la suscripción.' });
        const subs = await removePushSubscription(config.cosmosEndpoint, config.cosmosKey, config.householdId, body.endpoint);
        return json(200, { ok: true, count: subs.length });
      }

      // POST: prueba inmediata
      if (body?.action === 'test') {
        if (!enabled) return json(503, { error: 'Las claves VAPID no están configuradas en el servidor.' });
        webpush.setVapidDetails(config.vapidSubject, config.vapidPublicKey, config.vapidPrivateKey);

        const subs = await loadPushSubscriptions(config.cosmosEndpoint, config.cosmosKey, config.householdId);
        const targets = body.endpoint ? subs.filter(s => s.endpoint === body.endpoint) : subs;
        if (targets.length === 0) {
          return json(404, { error: 'No hay dispositivos suscritos para enviar la prueba.' });
        }

        const payload = JSON.stringify({
          title: 'FinAI · Notificaciones activas',
          body: 'Recibirás aquí tu cupo diario a las 8:00 AM, alertas de presupuesto y resumen semanal.',
          url: '/'
        });

        let sent = 0;
        const expiredEndpoints = new Set();
        for (const sub of targets) {
          try {
            await webpush.sendNotification(sub, payload);
            sent += 1;
          } catch (err) {
            if (err?.statusCode === 404 || err?.statusCode === 410) {
              expiredEndpoints.add(sub.endpoint);
            } else {
              context.warn('Error enviando push de prueba:', err?.message || err);
            }
          }
        }

        if (expiredEndpoints.size > 0) {
          const remaining = subs.filter(s => !expiredEndpoints.has(s.endpoint));
          await savePushSubscriptions(config.cosmosEndpoint, config.cosmosKey, config.householdId, remaining);
        }

        return json(200, { ok: sent > 0, sent, total: targets.length });
      }

      // POST: registrar suscripción
      if (!isValidPushSubscription(body?.subscription)) {
        return json(400, { error: 'Suscripción push inválida.' });
      }
      const subs = await upsertPushSubscription(
        config.cosmosEndpoint,
        config.cosmosKey,
        config.householdId,
        body.subscription,
        body.deviceLabel || ''
      );
      return json(200, { ok: true, count: subs.length });
    } catch (err) {
      context.error('Error en /api/push:', err);
      return json(500, { error: 'Error interno procesando notificaciones push.' });
    }
  }
});

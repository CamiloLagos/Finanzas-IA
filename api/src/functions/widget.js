/**
 * GET /api/widget — Resumen ligero de finanzas personales y semáforo para el widget de iPhone (Scriptable).
 * Protegido mediante WIDGET_TOKEN enviado en el encabezado `x-widget-token` o query `?token=`.
 */
import { app } from '@azure/functions';
import { getConfig } from '../lib/config.js';
import { safeEqual } from '../lib/auth.js';
import { createStateStore } from '../lib/stateStore.js';
import { buildWidgetSummary } from '../lib/widgetSummary.js';

function json(status, body) {
  return { status, jsonBody: body, headers: { 'Cache-Control': 'no-store' } };
}

app.http('widget', {
  methods: ['GET'],
  route: 'widget',
  authLevel: 'anonymous',
  handler: async (request, context) => {
    const config = getConfig();

    if (!config.widgetToken) {
      return json(503, { error: 'Widget no configurado en el servidor (falta WIDGET_TOKEN).' });
    }
    if (!config.cosmosEndpoint || !config.cosmosKey) {
      return json(500, { error: 'La API no tiene configurado Cosmos DB.' });
    }

    const headerToken = request.headers.get('x-widget-token') || '';
    const queryToken = request.query?.get?.('token') || '';
    const provided = headerToken || queryToken;

    if (!safeEqual(provided, config.widgetToken)) {
      return json(401, { error: 'Token de widget inválido o ausente.' });
    }

    try {
      const store = createStateStore(config);
      const loaded = await store.load();
      const summary = buildWidgetSummary(loaded.state || {}, { timeZone: config.timeZone });
      return json(200, summary);
    } catch (err) {
      context.error('Error en /api/widget:', err);
      return json(500, { error: 'Error interno calculando el resumen del widget.' });
    }
  }
});

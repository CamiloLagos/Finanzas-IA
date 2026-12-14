/**
 * GET  /api/state  → { state, etag }   Estado financiero del hogar.
 * PUT  /api/state  ← { state, etag }   Guarda con concurrencia optimista (412 si alguien guardó antes).
 *
 * Requiere sesión iniciada con el rol configurado (ALLOWED_ROLE, por defecto "familia").
 */
import { app } from '@azure/functions';
import { getConfig } from '../lib/config.js';
import { getClientPrincipal, hasRole } from '../lib/auth.js';
import { createStateStore } from '../lib/stateStore.js';

const STATE_KEYS = ['balance', 'transactions', 'cards', 'vehicleLoans', 'friends', 'fixedSalary', 'recurringBills', 'housingProjects', 'annualPayments', 'forecastSettings', 'categoryBudgets', 'investments'];
const ARRAY_KEYS = ['transactions', 'cards', 'vehicleLoans', 'friends', 'recurringBills', 'housingProjects', 'annualPayments', 'investments'];

function json(status, body) {
  return { status, jsonBody: body, headers: { 'Cache-Control': 'no-store' } };
}

function isValidState(state) {
  return !!state && typeof state === 'object' && !Array.isArray(state) &&
    ARRAY_KEYS.every(k => state[k] === undefined || Array.isArray(state[k]));
}

app.http('state', {
  methods: ['GET', 'PUT'],
  route: 'state',
  authLevel: 'anonymous', // la autenticación la hace Static Web Apps (ver staticwebapp.config.json)
  handler: async (request, context) => {
    const config = getConfig();
    const principal = getClientPrincipal(request.headers);
    if (!hasRole(principal, config.allowedRole)) {
      return json(principal ? 403 : 401, { error: 'No autorizado' });
    }
    if (!config.cosmosEndpoint || !config.cosmosKey) {
      return json(500, { error: 'La API no tiene configurado Cosmos DB.' });
    }

    const store = createStateStore(config);

    try {
      if (request.method === 'GET') {
        const loaded = await store.load();
        return json(200, { state: loaded.state, etag: loaded.etag });
      }

      let body;
      try {
        body = await request.json();
      } catch {
        return json(400, { error: 'JSON inválido' });
      }
      if (!isValidState(body?.state)) {
        return json(400, { error: 'Estado financiero inválido' });
      }

      const state = Object.fromEntries(STATE_KEYS.map(k => [k, body.state[k]]));
      const saved = await store.save(state, body.etag || null);
      if (saved.success) {
        context.log(`Estado guardado por ${principal.userDetails} (${principal.identityProvider})`);
        return json(200, { etag: saved.etag });
      }
      if (saved.conflict) {
        return json(412, { error: saved.error, conflict: true });
      }
      return json(502, { error: saved.error });
    } catch (err) {
      context.error('Error en /api/state:', err);
      return json(500, { error: 'Error interno al acceder a los datos.' });
    }
  }
});

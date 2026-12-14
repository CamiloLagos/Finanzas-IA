/**
 * Sincronización del estado financiero a través de la API (/api/state) en lugar de conectarse
 * directo a Cosmos DB desde el navegador. Misma forma de respuesta que cosmosSync.js, para
 * que App.jsx pueda cambiar de uno a otro sin reescribir su lógica.
 *
 * La sesión la maneja Azure Static Web Apps (cookie): no hay claves en el navegador.
 */

const STATE_URL = '/api/state';

async function readJson(response) {
  try {
    return await response.json();
  } catch {
    return {};
  }
}

/**
 * @returns {Promise<{ success: true, state: object, etag: string|null } | { success: false, error: string, unauthorized?: boolean }>}
 */
export async function loadStateFromApi() {
  try {
    const response = await fetch(STATE_URL, { credentials: 'same-origin', cache: 'no-store' });
    const data = await readJson(response);
    if (response.status === 401 || response.status === 403) {
      return { success: false, unauthorized: true, error: 'Sesión no iniciada o sin permiso.' };
    }
    if (!response.ok) {
      return { success: false, error: data.error || `Error ${response.status} leyendo /api/state` };
    }
    if (!data.state) {
      return { success: false, error: 'no_found' };
    }
    return {
      success: true,
      etag: data.etag || null,
      state: {
        balance: data.state.balance !== undefined ? data.state.balance : 0,
        transactions: data.state.transactions || [],
        cards: data.state.cards || [],
        vehicleLoans: data.state.vehicleLoans || [],
        friends: data.state.friends || [],
        fixedSalary: data.state.fixedSalary || 0,
        recurringBills: data.state.recurringBills || [],
        housingProjects: data.state.housingProjects || [],
        annualPayments: data.state.annualPayments || [],
        forecastSettings: data.state.forecastSettings || null
      }
    };
  } catch (error) {
    return { success: false, error: error.message || 'Error de red al leer /api/state' };
  }
}

/**
 * @param {object} state
 * @param {{ etag?: string|null }} [options]
 * @returns {Promise<{ success: true, etag: string|null } | { success: false, conflict?: boolean, unauthorized?: boolean, error: string }>}
 */
export async function saveStateToApi(state, options = {}) {
  try {
    const response = await fetch(STATE_URL, {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state, etag: options.etag || null })
    });
    const data = await readJson(response);
    if (response.ok) return { success: true, etag: data.etag || null };
    if (response.status === 412) return { success: false, conflict: true, error: data.error || 'Conflicto de concurrencia (412).' };
    if (response.status === 401 || response.status === 403) {
      return { success: false, unauthorized: true, error: 'Sesión no iniciada o sin permiso.' };
    }
    return { success: false, error: data.error || `Error ${response.status} guardando en /api/state` };
  } catch (error) {
    return { success: false, error: error.message || 'Error de red al guardar en /api/state' };
  }
}

/**
 * Usuario de la sesión actual (endpoint integrado de Static Web Apps).
 * @returns {Promise<{ userDetails: string, identityProvider: string, userRoles: string[] } | null>}
 */
export async function getCurrentUser() {
  try {
    const response = await fetch('/.auth/me', { credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) return null;
    const data = await response.json();
    return data?.clientPrincipal || null;
  } catch {
    return null;
  }
}

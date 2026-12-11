import { loadStateFromCosmos, saveStateToCosmos } from '../shared/cosmosSync.js';

/**
 * Acceso al documento financiero del hogar en Cosmos DB con concurrencia optimista (_etag).
 */
export function createStateStore(config) {
  const { cosmosEndpoint, cosmosKey, householdId } = config;

  async function load() {
    const result = await loadStateFromCosmos(cosmosEndpoint, cosmosKey, householdId);
    if (result.success) {
      return { found: true, state: result.state, etag: result.etag || null };
    }
    if (result.error === 'no_found' || String(result.error || '').startsWith('Documento no encontrado')) {
      return { found: false, state: null, etag: null };
    }
    throw new Error(result.error || 'No se pudo leer Cosmos DB');
  }

  /**
   * Guarda el estado. Sin etag solo se permite crear el documento si aún no existe,
   * para que nunca se sobrescriba a ciegas lo que guardó otro proceso.
   * @returns {Promise<{ success: true, etag: string|null } | { success: false, conflict?: boolean, error: string }>}
   */
  async function save(state, etag) {
    if (!etag) {
      const existing = await load();
      if (existing.found) {
        return { success: false, conflict: true, error: 'El documento ya existe: se requiere etag.' };
      }
    }
    const result = await saveStateToCosmos(cosmosEndpoint, cosmosKey, householdId, state, { etag: etag || undefined });
    if (result.success) return { success: true, etag: result.etag || null };
    return { success: false, conflict: !!result.conflict, error: result.error || 'Error guardando en Cosmos DB' };
  }

  return { load, save };
}

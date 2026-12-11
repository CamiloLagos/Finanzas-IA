import { timingSafeEqual } from 'node:crypto';

/**
 * Lee el usuario autenticado que Static Web Apps inyecta en el encabezado x-ms-client-principal.
 * @param {{ get(name: string): string | null }} headers
 * @returns {{ userId: string, userDetails: string, identityProvider: string, userRoles: string[] } | null}
 */
export function getClientPrincipal(headers) {
  const encoded = headers?.get?.('x-ms-client-principal');
  if (!encoded) return null;
  try {
    const principal = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
    if (!principal || !principal.userId) return null;
    return {
      userId: String(principal.userId),
      userDetails: String(principal.userDetails || ''),
      identityProvider: String(principal.identityProvider || ''),
      userRoles: Array.isArray(principal.userRoles) ? principal.userRoles.map(String) : []
    };
  } catch {
    return null;
  }
}

/**
 * Verifica que el usuario tenga el rol requerido. Las rutas ya están protegidas en
 * staticwebapp.config.json; esto es una segunda barrera dentro de la función.
 */
export function hasRole(principal, role) {
  return !!principal && principal.userRoles.includes(role);
}

/**
 * Comparación de secretos en tiempo constante.
 */
export function safeEqual(a, b) {
  const bufA = Buffer.from(String(a ?? ''), 'utf8');
  const bufB = Buffer.from(String(b ?? ''), 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

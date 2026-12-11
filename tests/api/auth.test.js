import { describe, it, expect } from 'vitest';
import { getClientPrincipal, hasRole, safeEqual } from '../../api/src/lib/auth.js';
import { getConfig } from '../../api/src/lib/config.js';

const headersWith = (value) => ({ get: (name) => (name === 'x-ms-client-principal' ? value : null) });
const encode = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64');

describe('getClientPrincipal / hasRole', () => {
  it('lee el usuario y sus roles desde el encabezado de Static Web Apps', () => {
    const principal = getClientPrincipal(headersWith(encode({
      userId: 'abc', userDetails: 'camilo', identityProvider: 'github', userRoles: ['anonymous', 'authenticated', 'familia']
    })));
    expect(principal.userDetails).toBe('camilo');
    expect(hasRole(principal, 'familia')).toBe(true);
  });

  it('un usuario autenticado sin invitación no tiene el rol familia', () => {
    const principal = getClientPrincipal(headersWith(encode({ userId: 'x', userRoles: ['anonymous', 'authenticated'] })));
    expect(hasRole(principal, 'familia')).toBe(false);
  });

  it('encabezado ausente o corrupto = sin sesión', () => {
    expect(getClientPrincipal(headersWith(null))).toBeNull();
    expect(getClientPrincipal(headersWith('%%%no-base64'))).toBeNull();
    expect(hasRole(null, 'familia')).toBe(false);
  });
});

describe('safeEqual', () => {
  it('compara secretos y rechaza vacíos', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
    expect(safeEqual('', '')).toBe(false);
    expect(safeEqual(null, undefined)).toBe(false);
  });
});

describe('getConfig', () => {
  it('normaliza la lista de chats autorizados y usa valores por defecto', () => {
    const config = getConfig({ TELEGRAM_ALLOWED_CHAT_IDS: ' 1, 2 ,,3 ' });
    expect([...config.allowedChatIds]).toEqual(['1', '2', '3']);
    expect(config.householdId).toBe('hogar-lagos');
    expect(config.allowedRole).toBe('familia');
    expect(config.timeZone).toBe('America/Bogota');
  });
});

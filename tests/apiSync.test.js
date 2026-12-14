import { describe, it, expect, vi, afterEach } from 'vitest';
import { loadStateFromApi } from '../src/services/apiSync.js';

afterEach(() => vi.unstubAllGlobals());

describe('loadStateFromApi', () => {
  it('conserva vivienda, pagos anuales y ajustes del pronóstico (si no, el autoguardado los borra)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        etag: 'e1',
        state: {
          balance: 10,
          housingProjects: [{ id: 'h1' }],
          annualPayments: [{ id: 'a1', name: 'SOAT' }],
          forecastSettings: { payDays: [15, 30] }
        }
      })
    })));
    const res = await loadStateFromApi();
    expect(res.success).toBe(true);
    expect(res.state.housingProjects).toEqual([{ id: 'h1' }]);
    expect(res.state.annualPayments).toEqual([{ id: 'a1', name: 'SOAT' }]);
    expect(res.state.forecastSettings).toEqual({ payDays: [15, 30] });
  });
});

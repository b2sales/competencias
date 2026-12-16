import { describe, expect, it } from 'vitest';
import { deriveSessionId, sessionExpiry, signTimekeeperSession, verifyTimekeeperSession } from '../auth.js';

const SECRET = 'test-secret-with-enough-length-1234567890';

describe('sessionId estable por persona', () => {
  it('es el mismo al volver a ingresar, sin importar mayúsculas, tildes ni espacios', () => {
    const a = deriveSessionId(SECRET, 'comp-1', 'Ana', 'Pérez');
    expect(deriveSessionId(SECRET, 'comp-1', '  ana ', 'PEREZ')).toBe(a);
    expect(a).toMatch(/^[0-9a-f]{32}$/);
  });

  it('cambia con la persona, la competencia o la clave', () => {
    const a = deriveSessionId(SECRET, 'comp-1', 'Ana', 'Pérez');
    expect(deriveSessionId(SECRET, 'comp-1', 'Ana', 'Gómez')).not.toBe(a);
    expect(deriveSessionId(SECRET, 'comp-2', 'Ana', 'Pérez')).not.toBe(a);
    expect(deriveSessionId('otra-clave-0000000000000000000000', 'comp-1', 'Ana', 'Pérez')).not.toBe(a);
  });
});

describe('sesión del cronometrista', () => {
  // Competencia el 20/12/2026 (hora argentina): vence el 21/12 a las 23:59:59.999 (-03:00).
  const competitionDate = '2026-12-20';
  const dayBefore = Date.parse('2026-12-19T12:00:00-03:00');
  const session = { sessionId: 'sess-1', competitionId: 'comp-1', firstName: 'Ana', lastName: 'Pérez' };

  it('vence al fin del día siguiente a la competencia', () => {
    expect(sessionExpiry(competitionDate)).toBe(Date.parse('2026-12-22T00:00:00-03:00') - 1);
  });

  it('firma y verifica el token con nombre, apellido y competencia', async () => {
    const { token } = await signTimekeeperSession(SECRET, session, competitionDate, dayBefore);
    await expect(verifyTimekeeperSession(SECRET, `Bearer ${token}`)).resolves.toEqual(session);
  });

  it('rechaza tokens manipulados, de otra clave o ausentes', async () => {
    const { token } = await signTimekeeperSession(SECRET, session, competitionDate, dayBefore);
    await expect(verifyTimekeeperSession('clave-incorrecta-0000000000000000', `Bearer ${token}`)).rejects.toThrow();
    await expect(verifyTimekeeperSession(SECRET, `Bearer ${token}x`)).rejects.toThrow();
    await expect(verifyTimekeeperSession(SECRET, undefined)).rejects.toThrow();
  });

  it('rechaza una sesión vencida', async () => {
    // Emitida en 2020 para una competencia de 2020: ya venció.
    const issuedAt = Date.parse('2020-01-02T12:00:00-03:00');
    const { token } = await signTimekeeperSession(SECRET, session, '2020-01-01', issuedAt);
    await expect(verifyTimekeeperSession(SECRET, `Bearer ${token}`)).rejects.toThrow();
  });
});

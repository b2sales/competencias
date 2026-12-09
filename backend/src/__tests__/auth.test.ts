import { describe, expect, it } from 'vitest';
import {
  codesMatch,
  generateLoginCode,
  hashLoginCode,
  loginCodeExpiry,
  sessionExpiry,
  signTeacherSession,
  verifyTeacherSession,
} from '../auth.js';

const SECRET = 'test-secret-with-enough-length-1234567890';

describe('códigos de acceso de profesores', () => {
  it('genera códigos de 6 dígitos', () => {
    for (let i = 0; i < 50; i++) {
      expect(generateLoginCode()).toMatch(/^\d{6}$/);
    }
  });

  it('el hash depende del profesor y del código, y compara en tiempo constante', () => {
    const hash = hashLoginCode(SECRET, 'teacher-1', '123456');
    expect(codesMatch(hash, hashLoginCode(SECRET, 'teacher-1', '123456'))).toBe(true);
    expect(codesMatch(hash, hashLoginCode(SECRET, 'teacher-1', '123457'))).toBe(false);
    expect(codesMatch(hash, hashLoginCode(SECRET, 'teacher-2', '123456'))).toBe(false);
    expect(codesMatch(hash, hashLoginCode('otra-clave-distinta-0000000000', 'teacher-1', '123456'))).toBe(false);
  });

  it('el código vence a los 15 minutos', () => {
    const now = 1_000_000;
    const { expiresAt, ttl } = loginCodeExpiry(now);
    expect(expiresAt - now).toBe(15 * 60 * 1000);
    expect(ttl).toBe(Math.floor(expiresAt / 1000));
  });
});

describe('sesión del profesor', () => {
  // Competencia el 20/12/2026 (hora argentina): vence el 21/12 a las 23:59:59.999 (-03:00).
  const competitionDate = '2026-12-20';
  const dayBefore = Date.parse('2026-12-19T12:00:00-03:00');

  it('vence al fin del día siguiente a la competencia', () => {
    expect(sessionExpiry([competitionDate], dayBefore)).toBe(Date.parse('2026-12-22T00:00:00-03:00') - 1);
  });

  it('usa la competencia más lejana vigente', () => {
    const expiry = sessionExpiry(['2026-12-20', '2026-12-27'], dayBefore);
    expect(expiry).toBe(Date.parse('2026-12-29T00:00:00-03:00') - 1);
  });

  it('firma y verifica el token; rechaza tokens manipulados o de otra clave', async () => {
    const { token } = await signTeacherSession(SECRET, 'teacher-1', [competitionDate], dayBefore);
    await expect(verifyTeacherSession(SECRET, `Bearer ${token}`)).resolves.toBe('teacher-1');

    await expect(verifyTeacherSession('clave-incorrecta-0000000000000000', `Bearer ${token}`)).rejects.toThrow();
    await expect(verifyTeacherSession(SECRET, `Bearer ${token}x`)).rejects.toThrow();
    await expect(verifyTeacherSession(SECRET, undefined)).rejects.toThrow();
  });

  it('rechaza una sesión vencida', async () => {
    // Emitida en 2020 para una competencia de 2020: ya venció.
    const issuedAt = Date.parse('2020-01-02T12:00:00-03:00');
    const { token } = await signTeacherSession(SECRET, 'teacher-1', ['2020-01-01'], issuedAt);
    await expect(verifyTeacherSession(SECRET, `Bearer ${token}`)).rejects.toThrow();
  });
});

import { describe, expect, it } from 'vitest';
import {
  EMPTY_LIVE,
  LOCK_LEASE_MS,
  decideClaim,
  isLockActive,
  liveAgeMs,
  mergeTimekeepers,
  type TeamLock,
} from '../lockLogic.js';

const NOW = 1_000_000;

function lock(sessionId: string, expiresAt = NOW + LOCK_LEASE_MS): TeamLock {
  return {
    sessionId,
    firstName: 'Ana',
    lastName: 'Pérez',
    claimedAt: NOW - 5_000,
    expiresAt,
    live: EMPTY_LIVE,
    liveUpdatedAt: NOW - 2_000,
  };
}

describe('reserva de equipo por cronometrista', () => {
  it('un equipo libre se puede tomar', () => {
    expect(decideClaim(null, 'a', NOW)).toBe('acquire');
  });

  it('el mismo cronometrista renueva su reserva', () => {
    expect(decideClaim(lock('a'), 'a', NOW)).toBe('renew');
    // Aunque haya vencido, si nadie más la tomó sigue siendo suya.
    expect(decideClaim(lock('a', NOW - 1), 'a', NOW)).toBe('renew');
  });

  it('si lo tiene otra persona queda ocupado (solo lectura)', () => {
    expect(decideClaim(lock('a'), 'b', NOW)).toBe('busy');
  });

  it('una reserva vencida se puede tomar', () => {
    expect(decideClaim(lock('a', NOW - 1), 'b', NOW)).toBe('acquire');
    expect(isLockActive(lock('a', NOW), NOW)).toBe(false);
    expect(isLockActive(lock('a', NOW + 1), NOW)).toBe(true);
  });

  it('con force se toma el control aunque esté vigente', () => {
    expect(decideClaim(lock('a'), 'b', NOW, true)).toBe('acquire');
  });

  it('calcula hace cuánto se publicó el estado en vivo', () => {
    expect(liveAgeMs(lock('a'), NOW)).toBe(2_000);
    expect(liveAgeMs({ liveUpdatedAt: NOW + 10 }, NOW)).toBe(0);
  });
});

describe('registro de quién cronometró', () => {
  const ana = { firstName: 'Ana', lastName: 'Pérez', sessionId: 's1' };

  it('suma a cada persona una sola vez, aunque reingrese con otra sesión', () => {
    let list = mergeTimekeepers(undefined, ana);
    list = mergeTimekeepers(list, { firstName: 'Luis', lastName: 'Gómez', sessionId: 's2' });
    list = mergeTimekeepers(list, { firstName: 'ana', lastName: 'pérez', sessionId: 's3' });
    expect(list.map((t) => `${t.firstName} ${t.lastName}`)).toEqual(['Ana Pérez', 'Luis Gómez']);
  });

  it('distingue al organizador de un cronometrista con el mismo nombre', () => {
    const organizer = { firstName: 'Ana', lastName: 'Pérez', organizerEmail: 'ana@club.com' };
    expect(mergeTimekeepers([ana], organizer)).toHaveLength(2);
  });
});

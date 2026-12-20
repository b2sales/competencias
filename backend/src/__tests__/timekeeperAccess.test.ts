import { describe, expect, it } from 'vitest';
import type { LiveBoardTeam } from '@competencias/shared';
import { approvalMessage, canTimekeep } from '../timekeeperApproval.js';
import { HOLDER_STALE_MS, LOCK_LEASE_MS, EMPTY_LIVE, effectiveForce, lastBeatAgeMs, type TeamLock } from '../lockLogic.js';
import { shouldDeliver } from '../realtime.js';
import { stripPrivateBoardData } from '../liveBoard.js';
import { windowIndex } from '../rateLimit.js';

const NOW = 5_000_000;

/** Reserva cuyo último latido fue hace `beatAgoMs`. */
function lock(beatAgoMs: number): TeamLock {
  return {
    sessionId: 'a',
    firstName: 'Ana',
    lastName: 'Pérez',
    claimedAt: NOW - 60_000,
    expiresAt: NOW - beatAgoMs + LOCK_LEASE_MS,
    live: EMPTY_LIVE,
    liveUpdatedAt: NOW - beatAgoMs,
  };
}

describe('aprobación de cronometristas', () => {
  it('solo puede cronometrar quien está aprobado', () => {
    expect(canTimekeep('APPROVED')).toBe(true);
    expect(canTimekeep('PENDING')).toBe(false);
    expect(canTimekeep('REVOKED')).toBe(false);
    expect(canTimekeep(null)).toBe(false);
  });

  it('el mensaje distingue pendiente de rechazado', () => {
    expect(approvalMessage('PENDING')).toMatch(/apruebe/i);
    expect(approvalMessage('REVOKED')).toMatch(/quit/i);
  });
});

describe('tomar el control de un equipo (force)', () => {
  it('no sirve contra un titular que sigue mandando latidos', () => {
    expect(effectiveForce(lock(5_000), NOW, true)).toBe(false);
    expect(effectiveForce(lock(HOLDER_STALE_MS), NOW, true)).toBe(false);
  });

  it('sirve si el titular dejó de responder o su reserva venció', () => {
    expect(effectiveForce(lock(HOLDER_STALE_MS + 1), NOW, true)).toBe(true);
    expect(effectiveForce(lock(LOCK_LEASE_MS + 1), NOW, true)).toBe(true);
  });

  it('sin pedirlo o sin titular no hay force', () => {
    expect(effectiveForce(lock(HOLDER_STALE_MS + 1), NOW, false)).toBe(false);
    expect(effectiveForce(null, NOW, true)).toBe(false);
  });

  it('mide hace cuánto fue el último latido', () => {
    expect(lastBeatAgeMs(lock(12_000), NOW)).toBe(12_000);
  });
});

describe('avisos en tiempo real para el público', () => {
  it('el público recibe series y tablero, nunca las reservas', () => {
    expect(shouldDeliver('viewer', 'all', 'heat')).toBe(true);
    expect(shouldDeliver('viewer', 'all', 'locks')).toBe(false);
    expect(shouldDeliver('viewer', 'viewers', 'board')).toBe(true);
  });

  it('lo reservado al organizador no le llega al público', () => {
    expect(shouldDeliver('viewer', 'organizer', 'board')).toBe(false);
    expect(shouldDeliver('timekeeper', 'viewers', 'board')).toBe(false);
  });
});

describe('tablero público', () => {
  it('quita quién cronometra cada equipo sin tocar el original', () => {
    const team: LiveBoardTeam = {
      teamId: 't1',
      name: 'Delfines',
      ageCategoryName: null,
      genderCategory: 'MIXTA',
      heatId: 'h1',
      lane: 2,
      distanceMeters: 150,
      legsCount: 3,
      legs: [],
      currentSwimmer: 'Juan Gómez',
      lastLeg: null,
      closed: false,
      timekeeper: { firstName: 'Ana', lastName: 'Pérez', lastBeatAgeMs: 1000 },
      position: 1,
      officialPosition: false,
    };
    const board = { teams: [team], other: 'x' };
    const stripped = stripPrivateBoardData(board);
    expect(stripped.teams[0].timekeeper).toBeNull();
    expect(stripped.teams[0].name).toBe('Delfines');
    expect(stripped.other).toBe('x');
    expect(board.teams[0].timekeeper).not.toBeNull();
  });
});

describe('límite de pedidos', () => {
  it('agrupa los pedidos en ventanas fijas', () => {
    expect(windowIndex(0, 600_000)).toBe(0);
    expect(windowIndex(599_999, 600_000)).toBe(0);
    expect(windowIndex(600_000, 600_000)).toBe(1);
  });
});

import { describe, expect, it } from 'vitest';
import type { Heat, Team, TeamMember } from '@competencias/shared';
import { buildLiveBoardData, type BoardResult } from '../liveBoard.js';
import { LOCK_LEASE_MS, type TeamLock } from '../lockLogic.js';

const NOW = 1_000_000;

function member(dni: string, order: number, name: string): TeamMember {
  return { dni, firstName: name, lastName: 'X', gender: 'M', age: 30, order, legMeters: 50, time50mFreeMs: null };
}

function team(id: string, ageCategoryId: string | null, ageName: string | null, gender: Team['genderCategory']): Team {
  return {
    id,
    name: `Equipo ${id}`,
    eventId: 'e',
    members: [member(`${id}1`, 1, 'Ana'), member(`${id}2`, 2, 'Beto')],
    totalAge: 60,
    ageCategoryId,
    ageCategoryName: ageName,
    genderCategory: gender,
    createdAt: '',
    updatedAt: '',
  };
}

function result(teamId: string, legs: number, distanceMeters: number, extra: Partial<BoardResult> = {}): BoardResult {
  return {
    legs: Array.from({ length: legs }, (_, i) => ({
      legNumber: i + 1,
      roundNumber: Math.floor(i / 2) + 1,
      swimmerDni: `${teamId}${(i % 2) + 1}`,
      distanceMeters: 50,
      timeMs: 40_000,
    })),
    distanceMeters,
    timeMs: null,
    status: 'OK',
    ...extra,
  };
}

function heat(id: string, status: Heat['status'], teamIds: string[]): Heat {
  return {
    id,
    order: 1,
    startTime: '10:00',
    lanes: teamIds.map((teamId, i) => ({ teamId, lane: i + 1 })),
    status,
    startedAt: status === 'PENDING' ? null : NOW - 60_000,
    endedAt: status === 'FINISHED' ? NOW : null,
  };
}

const categories = [
  { id: 'c1', name: 'Hasta 100', minSumAge: 0, maxSumAge: 100 },
  { id: 'c2', name: '101 en adelante', minSumAge: 101, maxSumAge: 999 },
];

describe('tablero en vivo', () => {
  const teams = [
    team('a', 'c1', 'Hasta 100', 'MASCULINA'),
    team('b', 'c1', 'Hasta 100', 'MASCULINA'),
    team('c', 'c2', '101 en adelante', 'MIXTA'),
    team('d', 'c1', 'Hasta 100', 'MASCULINA'),
  ];

  it('rankea por metros dentro de cada categoría y deja afuera a los que no largaron', () => {
    const board = buildLiveBoardData({
      now: NOW,
      heats: [heat('h1', 'RUNNING', ['a', 'b', 'c']), heat('h2', 'PENDING', ['d'])],
      teams,
      results: new Map([
        ['a', result('a', 2, 100)],
        ['b', result('b', 3, 150)],
        ['c', result('c', 1, 50)],
      ]),
      locks: new Map(),
      teamAgeCategories: categories,
    });

    expect(board.partial).toBe(true);
    expect(board.ranking.map((g) => g.label)).toEqual(['Hasta 100 · Masculina', '101 en adelante · Mixta']);
    expect(board.ranking[0].teams.map((t) => [t.teamId, t.position])).toEqual([
      ['b', 1],
      ['a', 2],
    ]);
    expect(board.ranking[1].teams.map((t) => t.teamId)).toEqual(['c']);
    // "d" está en una serie pendiente: figura en la lista pero no en el ranking.
    const rowD = board.teams.find((t) => t.teamId === 'd')!;
    expect(rowD.position).toBeNull();
    expect(rowD.lane).toBe(1);
    expect(rowD.heatId).toBe('h2');
  });

  it('informa nadador actual, última pasada y carril', () => {
    const board = buildLiveBoardData({
      now: NOW,
      heats: [heat('h1', 'RUNNING', ['a', 'b'])],
      teams: teams.slice(0, 2),
      results: new Map([['a', result('a', 1, 50)]]),
      locks: new Map(),
      teamAgeCategories: categories,
    });
    const row = board.teams.find((t) => t.teamId === 'a')!;
    expect(row.currentSwimmer).toBe('Beto X');
    expect(row.lastLeg).toEqual({ swimmerName: 'Ana X', timeMs: 40_000 });
    expect(row.legsCount).toBe(1);
    expect(row.legs).toEqual([{ legNumber: 1, swimmerName: 'Ana X', distanceMeters: 50, timeMs: 40_000 }]);
    expect(row.lane).toBe(1);
  });

  it('lista las pasadas en orden con el nombre del integrante', () => {
    const board = buildLiveBoardData({
      now: NOW,
      heats: [heat('h1', 'RUNNING', ['a'])],
      teams: teams.slice(0, 1),
      results: new Map([['a', result('a', 3, 150)]]),
      locks: new Map(),
      teamAgeCategories: categories,
    });
    const row = board.teams.find((t) => t.teamId === 'a')!;
    expect(row.legs.map((l) => [l.legNumber, l.swimmerName])).toEqual([
      [1, 'Ana X'],
      [2, 'Beto X'],
      [3, 'Ana X'],
    ]);
  });

  it('muestra al cronometrista solo mientras la reserva está vigente', () => {
    const lock = (expiresAt: number): TeamLock => ({
      sessionId: 's',
      firstName: 'Lucía',
      lastName: 'Gómez',
      claimedAt: NOW - 30_000,
      expiresAt,
      live: { postaElapsedMs: null, legElapsedMs: null, closed: false },
      liveUpdatedAt: NOW - 5_000,
    });
    const run = (expiresAt: number) =>
      buildLiveBoardData({
        now: NOW,
        heats: [heat('h1', 'RUNNING', ['a'])],
        teams: [teams[0]],
        results: new Map(),
        locks: new Map([['a', lock(expiresAt)]]),
        teamAgeCategories: categories,
      }).teams[0].timekeeper;

    expect(run(NOW + LOCK_LEASE_MS - 10_000)).toMatchObject({ firstName: 'Lucía', lastBeatAgeMs: 10_000 });
    expect(run(NOW - 1)).toBeNull();
  });

  it('deja de ser parcial cuando todas las series terminaron y los equipos cerraron', () => {
    const closed = (id: string, distance: number) => result(id, 2, distance, { closed: true, timeMs: 3_600_000 });
    const board = buildLiveBoardData({
      now: NOW,
      heats: [heat('h1', 'FINISHED', ['a', 'b'])],
      teams: teams.slice(0, 2),
      results: new Map([
        ['a', closed('a', 100)],
        ['b', closed('b', 200)],
      ]),
      locks: new Map(),
      teamAgeCategories: categories,
    });
    expect(board.partial).toBe(false);
    expect(board.ranking[0].teams.map((t) => [t.teamId, t.closed])).toEqual([
      ['b', true],
      ['a', true],
    ]);
  });

  it('a igual distancia gana el menor tiempo', () => {
    const board = buildLiveBoardData({
      now: NOW,
      heats: [heat('h1', 'FINISHED', ['a', 'b'])],
      teams: teams.slice(0, 2),
      results: new Map([
        ['a', result('a', 2, 100, { closed: true, timeMs: 3_500_000 })],
        ['b', result('b', 2, 100, { closed: true, timeMs: 3_400_000 })],
      ]),
      locks: new Map(),
      teamAgeCategories: categories,
    });
    expect(board.ranking[0].teams.map((t) => t.teamId)).toEqual(['b', 'a']);
  });

  it('usa el puesto oficial cargado por el organizador', () => {
    const board = buildLiveBoardData({
      now: NOW,
      heats: [heat('h1', 'PENDING', ['a'])],
      teams: teams.slice(0, 1),
      results: new Map([['a', result('a', 2, 100, { closed: true, manualPosition: 6 })]]),
      locks: new Map(),
      teamAgeCategories: categories,
    });
    const row = board.teams.find((t) => t.teamId === 'a')!;
    expect(row.position).toBe(6);
    expect(row.officialPosition).toBe(true);
    expect(board.ranking[0].teams[0]).toMatchObject({ teamId: 'a', position: 6, officialPosition: true });
  });
});

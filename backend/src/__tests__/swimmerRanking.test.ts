import { describe, expect, it } from 'vitest';
import { rankSwimmer } from '@competencias/shared';
import { buildRankingRows, type RankingSwimmer } from '../swimmerRanking.js';

const swimmer = (dni: string, birthDate: string | null): RankingSwimmer => ({
  dni,
  firstName: `N${dni}`,
  lastName: `A${dni}`,
  gender: 'M',
  birthDate,
});

const team = (legs: { swimmerDni: string; distanceMeters: number; timeMs: number }[]) => ({ legs });

describe('ranking de 50 m del padrón', () => {
  const swimmers = [swimmer('1', '1990-01-01'), swimmer('2', '1991-01-01'), swimmer('3', null), swimmer('4', '1990-03-03')];
  const teams = [
    team([
      { swimmerDni: '1', distanceMeters: 50, timeMs: 30_000 },
      { swimmerDni: '2', distanceMeters: 50, timeMs: 29_000 },
      { swimmerDni: '1', distanceMeters: 100, timeMs: 50_000 },
      { swimmerDni: '9', distanceMeters: 50, timeMs: 20_000 },
    ]),
    team([
      { swimmerDni: '1', distanceMeters: 50, timeMs: 32_000 },
      { swimmerDni: '3', distanceMeters: 50, timeMs: 40_000 },
    ]),
  ];
  const rows = buildRankingRows(swimmers, teams, '2026-12-17');

  it('solo cuenta pasadas de 50 m y de nadadores del padrón', () => {
    expect(rows.map((r) => r.dni)).toEqual(['1', '2', '3', '4']);
    expect(rows[0]).toMatchObject({ best50Ms: 30_000, average50Ms: 31_000, passes50: 2, age: 36 });
    expect(rows[2]).toMatchObject({ age: null, passes50: 1 });
    expect(rows[3]).toMatchObject({ best50Ms: null, passes50: 0 });
  });

  it('ubica a cada nadador', () => {
    expect(rankSwimmer(rows, '2')?.best50.overall).toMatchObject({ position: 1, total: 3 });
    expect(rankSwimmer(rows, '1')?.best50.overall).toMatchObject({ position: 2, total: 3 });
    expect(rankSwimmer(rows, '3')?.ageGroup).toBeNull();
    expect(rankSwimmer(rows, '4')?.best50.overall).toBeNull();
  });
});

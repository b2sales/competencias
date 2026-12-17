import { describe, expect, it } from 'vitest';
import {
  buildRankingRow,
  buildSwimmerStats,
  rankSwimmer,
  standardDeviation,
  type StatsLegInput,
  type SwimmerStatsInput,
} from '../index.js';

const leg = (competitionId: string, date: string, timeMs: number, distanceMeters = 50, legNumber = 1): StatsLegInput => ({
  competitionId,
  competitionName: `Comp ${competitionId}`,
  competitionDate: date,
  teamName: 'Ballenatos',
  legNumber,
  distanceMeters,
  timeMs,
});

const base: SwimmerStatsInput = {
  birthDate: '1990-06-15',
  time50mFreeMs: 30_000,
  today: '2026-12-17',
  ageModes: { a: 'EXACT_DATE', b: 'COMPETITION_YEAR' },
  registrations: [],
  legs: [],
  individual: [],
  teams: [],
};

describe('desvío estándar', () => {
  it('es null con menos de dos valores y muestral con más', () => {
    expect(standardDeviation([])).toBeNull();
    expect(standardDeviation([30_000])).toBeNull();
    expect(standardDeviation([30_000, 32_000])).toBe(1414);
  });
});

describe('estadísticas del nadador', () => {
  const stats = buildSwimmerStats({
    ...base,
    ageModes: { a: 'EXACT_DATE', b: 'COMPETITION_YEAR', c: 'EXACT_DATE', d: 'EXACT_DATE' },
    legs: [
      leg('a', '2024-03-01', 34_000),
      leg('a', '2024-03-01', 36_000, 50, 2),
      leg('b', '2025-03-01', 33_000),
      leg('c', '2026-03-01', 31_000),
      leg('c', '2026-03-01', 33_000, 50, 2),
      leg('c', '2026-03-01', 70_000, 100, 3),
      leg('d', '2026-10-01', 0),
    ],
    individual: [
      { competitionId: 'c', competitionName: 'Comp c', competitionDate: '2026-03-01', eventId: 'e1', eventName: '50 libre', status: 'OK', timeMs: 29_500 },
      { competitionId: 'a', competitionName: 'Comp a', competitionDate: '2024-03-01', eventId: 'e1', eventName: '50 libre', status: 'OK', timeMs: 31_000 },
      { competitionId: 'a', competitionName: 'Comp a', competitionDate: '2024-03-01', eventId: 'e2', eventName: '100 libre', status: 'DSQ', timeMs: 60_000 },
    ],
    teams: [
      { competitionId: 'a', competitionName: 'Comp a', competitionDate: '2024-03-01', status: 'OK', distanceMeters: 1000, manualPosition: 1, ageCategoryName: '200-250', teammates: ['Ana Paz', 'Luis Gil'] },
      { competitionId: 'c', competitionName: 'Comp c', competitionDate: '2026-03-01', status: 'OK', distanceMeters: 1200, manualPosition: 3, ageCategoryName: '200-250', teammates: ['Ana Paz'] },
      { competitionId: 'b', competitionName: 'Comp b', competitionDate: '2025-03-01', status: 'OK', distanceMeters: 800, manualPosition: null, ageCategoryName: null, teammates: [] },
    ],
  });

  it('calcula la edad actual y la de cada competencia según su modo', () => {
    expect(stats.currentAge).toBe(36);
    const byDate = Object.fromEntries(stats.evolution.filter((p) => p.distanceMeters === 50).map((p) => [p.competitionId, p.age]));
    // a: fecha exacta (aún no cumplía 34), b: año de la competencia (35), c: fecha exacta (35)
    expect(byDate).toEqual({ a: 33, b: 35, c: 35 });
  });

  it('ignora pasadas sin tiempo y no mezcla distancias', () => {
    expect(stats.summary.legs).toBe(6);
    expect(stats.distances.map((d) => d.distanceMeters)).toEqual([50, 100]);
    const d50 = stats.distances[0];
    expect(d50.passes).toBe(5);
    expect(d50.bestMs).toBe(31_000);
    expect(d50.worstMs).toBe(36_000);
    expect(d50.averageMs).toBe(33_400);
  });

  it('mejores tiempos con competencia, fecha y edad', () => {
    expect(stats.legBests[0]).toMatchObject({ label: 'Pasada de 50 m', timeMs: 31_000, competitionDate: '2026-03-01', age: 35 });
    expect(stats.eventBests).toHaveLength(1);
    expect(stats.eventBests[0]).toMatchObject({ label: '50 libre', timeMs: 29_500, age: 35 });
    expect(stats.individualPoints).toHaveLength(2);
  });

  it('evolución del promedio por competencia, en orden de fecha', () => {
    const points = stats.evolution.filter((p) => p.distanceMeters === 50);
    expect(points.map((p) => p.competitionId)).toEqual(['a', 'b', 'c']);
    expect(points.map((p) => p.averageMs)).toEqual([35_000, 33_000, 32_000]);
    expect(points[0]).toMatchObject({ passes: 2, bestMs: 34_000, worstMs: 36_000 });
    expect(points[1].stdDevMs).toBeNull();
  });

  it('mejora desde la primera competencia y constancia', () => {
    const d50 = stats.distances[0];
    expect(d50.averageImprovementMs).toBe(3_000);
    expect(d50.bestImprovementMs).toBe(3_000);
    expect(d50.stdDevMs).toBe(1_817);
    expect(d50.cvPercent).toBe(5.4);
    // Una sola competencia de 100 m: no hay tendencia.
    expect(stats.distances[1].averageImprovementMs).toBeNull();
    expect(stats.distances[1].stdDevMs).toBeNull();
  });

  it('compara los últimos 12 meses contra el año anterior', () => {
    const d50 = stats.distances[0];
    // 2026-03-01 está en los últimos 12 meses; 2025-03-01 en el año anterior; 2024 queda afuera.
    expect(d50.lastYearAverageMs).toBe(32_000);
    expect(d50.previousYearAverageMs).toBe(33_000);
    expect(d50.yearOverYearMs).toBe(1_000);
  });

  it('agrupa por edad', () => {
    const rows = stats.byAge.filter((r) => r.distanceMeters === 50);
    expect(rows.map((r) => r.age)).toEqual([33, 35]);
    expect(rows[1]).toMatchObject({ passes: 3, averageMs: 32_333, bestMs: 31_000 });
  });

  it('cuenta postas, podios, compañeros y metros', () => {
    expect(stats.teams.total).toBe(3);
    expect(stats.teams.withPosition).toBe(2);
    expect(stats.teams.podiums).toEqual({ first: 1, second: 0, third: 1 });
    expect(stats.teams.topTeammates[0]).toEqual({ name: 'Ana Paz', count: 2 });
    expect(stats.teams.byCategory).toEqual([
      { name: '200-250', count: 2 },
      { name: 'Sin categoría', count: 1 },
    ]);
    expect(stats.teams.totalTeamMeters).toBe(3_000);
    expect(stats.summary.totalLegMeters).toBe(50 * 5 + 100);
  });

  it('compara el 50 m libre declarado con el real', () => {
    expect(stats.declared).toEqual({ declaredMs: 30_000, bestMs: 31_000, averageMs: 33_400, diffBestMs: 1_000, diffAverageMs: 3_400 });
  });

  it('cuenta competencias distintas hasta hoy', () => {
    expect(stats.summary.competitions).toBe(3);
    expect(stats.summary.competitionsLastYear).toBe(1);
    expect(stats.summary.firstCompetitionDate).toBe('2024-03-01');
    expect(stats.summary.lastCompetitionDate).toBe('2026-03-01');
  });

  it('sin datos devuelve todo vacío sin romper', () => {
    const empty = buildSwimmerStats({ ...base, birthDate: null, time50mFreeMs: null });
    expect(empty.currentAge).toBeNull();
    expect(empty.distances).toEqual([]);
    expect(empty.declared).toBeNull();
    expect(empty.teams.total).toBe(0);
    expect(empty.summary.firstCompetitionDate).toBeNull();
  });
});

describe('ranking de 50 m', () => {
  const today = '2026-12-17';
  const row = (dni: string, birthDate: string, times: number[]) =>
    buildRankingRow({ dni, gender: 'M', birthDate, today, legTimes50Ms: times });
  const rows = [
    row('1', '1990-01-01', [30_000, 31_000, 32_000]), // 36 años
    row('2', '1991-01-01', [29_000, 35_000, 36_000]), // 35 años
    row('3', '1960-01-01', [40_000, 41_000, 42_000]), // 66 años
    row('4', '1990-05-05', [28_000]), // 36 años, una sola pasada
    row('5', '1992-05-05', []), // sin pasadas
  ];

  it('arma la fila con mejor, promedio y edad actual', () => {
    expect(rows[0]).toMatchObject({ age: 36, best50Ms: 30_000, average50Ms: 31_000, passes50: 3 });
    expect(rows[4]).toMatchObject({ best50Ms: null, average50Ms: null, passes50: 0 });
  });

  it('ubica por mejor tiempo entre todos y en su grupo', () => {
    const r = rankSwimmer(rows, '1');
    expect(r?.ageGroup?.value).toBe('36-40');
    expect(r?.best50.overall).toEqual({ position: 3, total: 4, beatsPercent: 33 });
    expect(r?.best50.group).toEqual({ position: 2, total: 2, beatsPercent: 0 });
    expect(r?.swimmersInGroup).toBe(2);
  });

  it('el promedio exige un mínimo de pasadas', () => {
    expect(rankSwimmer(rows, '4')?.average50.overall).toBeNull();
    const r = rankSwimmer(rows, '1');
    expect(r?.average50.overall).toEqual({ position: 1, total: 3, beatsPercent: 100 });
    expect(r?.average50.groupAverageMs).toBe(31_000);
  });

  it('un nadador sin pasadas no tiene posición y uno desconocido da null', () => {
    const r = rankSwimmer(rows, '5');
    expect(r?.best50.overall).toBeNull();
    expect(rankSwimmer(rows, 'x')).toBeNull();
  });
});

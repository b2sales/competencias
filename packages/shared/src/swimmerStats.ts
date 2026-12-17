import { computeAge } from './age.js';
import { lastTwelveMonthsRange, subtractYears } from './competitor.js';
import type { AgeCalculationMode, Gender } from './types.js';

/**
 * Estadísticas por nadador: lógica pura (sin acceso a datos) que usan el backend y las pruebas.
 *
 * Los tiempos de pasadas de distinta distancia no se mezclan: todo se calcula por distancia
 * (la de 50 m es la principal). La edad de cada dato es la que tenía el nadador en la fecha de
 * esa competencia, según el modo de cálculo de edad de la competencia.
 */

/** Distancia de pasada que se usa como referencia (ranking, tiempo declarado). */
export const MAIN_LEG_DISTANCE = 50;
/** Mínimo de pasadas de 50 m para entrar al ranking de promedio (con menos, el promedio no dice nada). */
export const MIN_PASSES_FOR_AVERAGE_RANKING = 3;

/* --------------------------------- Entrada ---------------------------------- */

export interface StatsLegInput {
  competitionId: string;
  competitionName: string;
  competitionDate: string;
  teamName: string;
  legNumber: number;
  distanceMeters: number;
  timeMs: number;
}

export interface StatsIndividualInput {
  competitionId: string;
  competitionName: string;
  competitionDate: string;
  eventId: string;
  eventName: string;
  status: string;
  timeMs: number | null;
}

export interface StatsTeamInput {
  competitionId: string;
  competitionName: string;
  competitionDate: string;
  status: string;
  distanceMeters: number;
  manualPosition: number | null;
  ageCategoryName: string | null;
  teammates: string[];
}

export interface SwimmerStatsInput {
  birthDate: string | null;
  time50mFreeMs: number | null;
  /** Hoy (YYYY-MM-DD, hora argentina). */
  today: string;
  /** Modo de cálculo de edad por competencia; si falta una competencia se usa la fecha exacta. */
  ageModes: Record<string, AgeCalculationMode>;
  /** Competencias en las que se inscribió (para contar participaciones aunque no tenga tiempos). */
  registrations: { competitionId: string; competitionDate: string }[];
  legs: StatsLegInput[];
  individual: StatsIndividualInput[];
  teams: StatsTeamInput[];
}

/* --------------------------------- Salida ----------------------------------- */

export interface StatsBest {
  /** Pasada de posta (por distancia) o prueba individual. */
  kind: 'LEG' | 'INDIVIDUAL';
  label: string;
  timeMs: number;
  competitionName: string;
  competitionDate: string;
  /** Edad al lograr la marca. */
  age: number | null;
}

export interface StatsEvolutionPoint {
  distanceMeters: number;
  competitionId: string;
  competitionName: string;
  competitionDate: string;
  age: number | null;
  passes: number;
  averageMs: number;
  bestMs: number;
  worstMs: number;
  /** Desvío estándar de las pasadas de esa competencia (null con una sola pasada). */
  stdDevMs: number | null;
}

export interface StatsLegPoint {
  distanceMeters: number;
  competitionName: string;
  competitionDate: string;
  teamName: string;
  legNumber: number;
  age: number | null;
  timeMs: number;
}

export interface StatsIndividualPoint {
  eventId: string;
  eventName: string;
  competitionName: string;
  competitionDate: string;
  age: number | null;
  timeMs: number;
}

export interface StatsAgeRow {
  distanceMeters: number;
  age: number;
  passes: number;
  averageMs: number;
  bestMs: number;
}

export interface StatsDistanceSummary {
  distanceMeters: number;
  passes: number;
  bestMs: number;
  averageMs: number;
  worstMs: number;
  /** Desvío estándar de todas las pasadas (null con una sola). */
  stdDevMs: number | null;
  /** Coeficiente de variación en %: cuanto más bajo, más constante. */
  cvPercent: number | null;
  firstCompetitionAverageMs: number | null;
  lastCompetitionAverageMs: number | null;
  /** Primera competencia menos última (positivo = mejoró). Null con menos de dos competencias. */
  averageImprovementMs: number | null;
  /** Mejor marca de la primera competencia menos la mejor marca actual (positivo = mejoró). */
  bestImprovementMs: number | null;
  lastYearAverageMs: number | null;
  previousYearAverageMs: number | null;
  /** Promedio del año anterior menos el de los últimos 12 meses (positivo = mejoró). */
  yearOverYearMs: number | null;
}

export interface StatsTeamsSummary {
  total: number;
  withPosition: number;
  podiums: { first: number; second: number; third: number };
  topTeammates: { name: string; count: number }[];
  byCategory: { name: string; count: number }[];
  totalTeamMeters: number;
}

export interface StatsDeclared {
  declaredMs: number;
  bestMs: number;
  averageMs: number;
  /** Real menos declarado (negativo = nada más rápido de lo que declaró). */
  diffBestMs: number;
  diffAverageMs: number;
}

export interface SwimmerStats {
  currentAge: number | null;
  summary: {
    competitions: number;
    competitionsLastYear: number;
    teams: number;
    legs: number;
    individualResults: number;
    totalLegMeters: number;
    firstCompetitionDate: string | null;
    lastCompetitionDate: string | null;
  };
  legBests: StatsBest[];
  eventBests: StatsBest[];
  distances: StatsDistanceSummary[];
  evolution: StatsEvolutionPoint[];
  byAge: StatsAgeRow[];
  legPoints: StatsLegPoint[];
  individualPoints: StatsIndividualPoint[];
  teams: StatsTeamsSummary;
  declared: StatsDeclared | null;
}

/* -------------------------------- Utilidades -------------------------------- */

function mean(values: number[]): number {
  return Math.round(values.reduce((acc, v) => acc + v, 0) / values.length);
}

/** Desvío estándar muestral (null si hay menos de dos valores). */
export function standardDeviation(values: number[]): number | null {
  if (values.length < 2) return null;
  const avg = values.reduce((acc, v) => acc + v, 0) / values.length;
  const variance = values.reduce((acc, v) => acc + (v - avg) ** 2, 0) / (values.length - 1);
  return Math.round(Math.sqrt(variance));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function ageOn(
  input: Pick<SwimmerStatsInput, 'birthDate' | 'ageModes'>,
  competitionId: string,
  date: string,
): number | null {
  if (!input.birthDate) return null;
  return computeAge(input.birthDate, date, input.ageModes[competitionId] ?? 'EXACT_DATE');
}

function groupBy<T>(items: T[], keyOf: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const list = map.get(key);
    if (list) list.push(item);
    else map.set(key, [item]);
  }
  return map;
}

/* ------------------------------- Estadísticas -------------------------------- */

export function buildSwimmerStats(input: SwimmerStatsInput): SwimmerStats {
  const legs = [...input.legs]
    .filter((l) => Number.isFinite(l.timeMs) && l.timeMs > 0)
    .sort((a, b) => a.competitionDate.localeCompare(b.competitionDate) || a.legNumber - b.legNumber);

  const legPoints: StatsLegPoint[] = legs.map((l) => ({
    distanceMeters: l.distanceMeters,
    competitionName: l.competitionName,
    competitionDate: l.competitionDate,
    teamName: l.teamName,
    legNumber: l.legNumber,
    age: ageOn(input, l.competitionId, l.competitionDate),
    timeMs: l.timeMs,
  }));

  /* Mejores tiempos: pasadas por distancia (en empate queda la más antigua). */
  const legBests: StatsBest[] = [];
  const legsByDistance = groupBy(legs, (l) => String(l.distanceMeters));
  const distanceKeys = [...legsByDistance.keys()].map(Number).sort((a, b) => a - b);
  for (const distance of distanceKeys) {
    const list = legsByDistance.get(String(distance)) as StatsLegInput[];
    const best = list.reduce((acc, l) => (l.timeMs < acc.timeMs ? l : acc), list[0]);
    legBests.push({
      kind: 'LEG',
      label: `Pasada de ${distance} m`,
      timeMs: best.timeMs,
      competitionName: best.competitionName,
      competitionDate: best.competitionDate,
      age: ageOn(input, best.competitionId, best.competitionDate),
    });
  }

  /* Pruebas individuales: solo resultados OK con tiempo. */
  const okIndividual = [...input.individual]
    .filter((r) => r.status === 'OK' && r.timeMs !== null && r.timeMs > 0)
    .sort((a, b) => a.competitionDate.localeCompare(b.competitionDate));
  const individualPoints: StatsIndividualPoint[] = okIndividual.map((r) => ({
    eventId: r.eventId,
    eventName: r.eventName,
    competitionName: r.competitionName,
    competitionDate: r.competitionDate,
    age: ageOn(input, r.competitionId, r.competitionDate),
    timeMs: r.timeMs as number,
  }));
  const eventBests: StatsBest[] = [];
  for (const rows of groupBy(okIndividual, (r) => r.eventId).values()) {
    const best = rows.reduce((acc, r) => ((r.timeMs as number) < (acc.timeMs as number) ? r : acc), rows[0]);
    eventBests.push({
      kind: 'INDIVIDUAL',
      label: best.eventName,
      timeMs: best.timeMs as number,
      competitionName: best.competitionName,
      competitionDate: best.competitionDate,
      age: ageOn(input, best.competitionId, best.competitionDate),
    });
  }
  eventBests.sort((a, b) => a.label.localeCompare(b.label, 'es'));

  /* Evolución por competencia y distancia. */
  const evolution: StatsEvolutionPoint[] = [];
  for (const distance of distanceKeys) {
    const byCompetition = groupBy(legsByDistance.get(String(distance)) as StatsLegInput[], (l) => l.competitionId);
    const points: StatsEvolutionPoint[] = [];
    for (const [competitionId, list] of byCompetition) {
      const times = list.map((l) => l.timeMs);
      points.push({
        distanceMeters: distance,
        competitionId,
        competitionName: list[0].competitionName,
        competitionDate: list[0].competitionDate,
        age: ageOn(input, competitionId, list[0].competitionDate),
        passes: times.length,
        averageMs: mean(times),
        bestMs: Math.min(...times),
        worstMs: Math.max(...times),
        stdDevMs: standardDeviation(times),
      });
    }
    points.sort((a, b) => a.competitionDate.localeCompare(b.competitionDate));
    evolution.push(...points);
  }

  /* Por edad (a los X años: promedio y mejor). */
  const byAge: StatsAgeRow[] = [];
  for (const distance of distanceKeys) {
    const withAge = legPoints.filter((p) => p.distanceMeters === distance && p.age !== null);
    for (const [age, list] of groupBy(withAge, (p) => String(p.age))) {
      const times = list.map((p) => p.timeMs);
      byAge.push({
        distanceMeters: distance,
        age: Number(age),
        passes: times.length,
        averageMs: mean(times),
        bestMs: Math.min(...times),
      });
    }
  }
  byAge.sort((a, b) => a.distanceMeters - b.distanceMeters || a.age - b.age);

  /* Resumen por distancia: promedio, constancia, mejora. */
  const range = lastTwelveMonthsRange(input.today);
  const previousFrom = subtractYears(range.from, 1);
  const distances: StatsDistanceSummary[] = distanceKeys.map((distance) => {
    const list = legsByDistance.get(String(distance)) as StatsLegInput[];
    const times = list.map((l) => l.timeMs);
    const averageMs = mean(times);
    const stdDevMs = standardDeviation(times);
    const points = evolution.filter((p) => p.distanceMeters === distance);
    const first = points[0];
    const last = points[points.length - 1];
    const hasTrend = points.length >= 2;
    const lastYear = list.filter((l) => l.competitionDate > range.from && l.competitionDate <= range.to);
    const previousYear = list.filter((l) => l.competitionDate > previousFrom && l.competitionDate <= range.from);
    const lastYearAverageMs = lastYear.length ? mean(lastYear.map((l) => l.timeMs)) : null;
    const previousYearAverageMs = previousYear.length ? mean(previousYear.map((l) => l.timeMs)) : null;
    const bestMs = Math.min(...times);
    return {
      distanceMeters: distance,
      passes: times.length,
      bestMs,
      averageMs,
      worstMs: Math.max(...times),
      stdDevMs,
      cvPercent: stdDevMs === null ? null : round1((stdDevMs / averageMs) * 100),
      firstCompetitionAverageMs: first?.averageMs ?? null,
      lastCompetitionAverageMs: last?.averageMs ?? null,
      averageImprovementMs: hasTrend ? first.averageMs - last.averageMs : null,
      bestImprovementMs: hasTrend ? first.bestMs - bestMs : null,
      lastYearAverageMs,
      previousYearAverageMs,
      yearOverYearMs:
        lastYearAverageMs !== null && previousYearAverageMs !== null ? previousYearAverageMs - lastYearAverageMs : null,
    };
  });

  /* Postas: puestos, podios y compañeros. */
  const teamsSorted = [...input.teams];
  const positions = teamsSorted.map((t) => t.manualPosition).filter((p): p is number => p !== null && p > 0);
  const teammateCounts = new Map<string, number>();
  for (const team of teamsSorted) {
    for (const name of new Set(team.teammates)) teammateCounts.set(name, (teammateCounts.get(name) ?? 0) + 1);
  }
  const categoryCounts = new Map<string, number>();
  for (const team of teamsSorted) {
    const name = team.ageCategoryName ?? 'Sin categoría';
    categoryCounts.set(name, (categoryCounts.get(name) ?? 0) + 1);
  }
  const byCountThenName = (a: { name: string; count: number }, b: { name: string; count: number }) =>
    b.count - a.count || a.name.localeCompare(b.name, 'es');
  const teams: StatsTeamsSummary = {
    total: teamsSorted.length,
    withPosition: positions.length,
    podiums: {
      first: positions.filter((p) => p === 1).length,
      second: positions.filter((p) => p === 2).length,
      third: positions.filter((p) => p === 3).length,
    },
    topTeammates: [...teammateCounts].map(([name, count]) => ({ name, count })).sort(byCountThenName).slice(0, 5),
    byCategory: [...categoryCounts].map(([name, count]) => ({ name, count })).sort(byCountThenName),
    totalTeamMeters: teamsSorted.reduce((acc, t) => acc + (t.distanceMeters || 0), 0),
  };

  /* Tiempo declarado de 50 m libre vs. real en pasadas de 50 m. */
  const main = distances.find((d) => d.distanceMeters === MAIN_LEG_DISTANCE);
  const declared: StatsDeclared | null =
    input.time50mFreeMs && main
      ? {
          declaredMs: input.time50mFreeMs,
          bestMs: main.bestMs,
          averageMs: main.averageMs,
          diffBestMs: main.bestMs - input.time50mFreeMs,
          diffAverageMs: main.averageMs - input.time50mFreeMs,
        }
      : null;

  /* Resumen general. */
  const competitionDates = new Map<string, string>();
  for (const r of input.registrations) competitionDates.set(r.competitionId, r.competitionDate);
  for (const item of [...legs, ...input.individual, ...input.teams]) {
    competitionDates.set(item.competitionId, item.competitionDate);
  }
  const pastDates = [...competitionDates.values()].filter((d) => d <= input.today).sort();
  const lastYearCount = pastDates.filter((d) => d > range.from && d <= range.to).length;

  return {
    currentAge: input.birthDate ? computeAge(input.birthDate, input.today, 'EXACT_DATE') : null,
    summary: {
      competitions: pastDates.length,
      competitionsLastYear: lastYearCount,
      teams: teams.total,
      legs: legs.length,
      individualResults: input.individual.length,
      totalLegMeters: legs.reduce((acc, l) => acc + l.distanceMeters, 0),
      firstCompetitionDate: pastDates[0] ?? null,
      lastCompetitionDate: pastDates[pastDates.length - 1] ?? null,
    },
    legBests,
    eventBests,
    distances,
    evolution,
    byAge,
    legPoints,
    individualPoints,
    teams,
    declared,
  };
}

/* ---------------------------------- Ranking ---------------------------------- */

export const AGE_GROUPS = [
  { value: '0-20', label: 'Hasta 20 años', min: 0, max: 20 },
  { value: '21-25', label: '21 a 25 años', min: 21, max: 25 },
  { value: '26-30', label: '26 a 30 años', min: 26, max: 30 },
  { value: '31-35', label: '31 a 35 años', min: 31, max: 35 },
  { value: '36-40', label: '36 a 40 años', min: 36, max: 40 },
  { value: '41-45', label: '41 a 45 años', min: 41, max: 45 },
  { value: '46-50', label: '46 a 50 años', min: 46, max: 50 },
  { value: '51-60', label: '51 a 60 años', min: 51, max: 60 },
  { value: '61-200', label: 'Más de 60 años', min: 61, max: 200 },
] as const;

export function ageGroupOf(age: number | null): (typeof AGE_GROUPS)[number] | null {
  if (age === null) return null;
  return AGE_GROUPS.find((g) => age >= g.min && age <= g.max) ?? null;
}

/** Datos de un nadador para el ranking de pasadas de 50 m. */
export interface RankingRow {
  dni: string;
  gender: Gender;
  /** Edad actual (null si no tiene fecha de nacimiento). */
  age: number | null;
  best50Ms: number | null;
  average50Ms: number | null;
  passes50: number;
}

export function buildRankingRow(input: {
  dni: string;
  gender: Gender;
  birthDate: string | null;
  today: string;
  /** Tiempos de sus pasadas de 50 m. */
  legTimes50Ms: number[];
}): RankingRow {
  const times = input.legTimes50Ms.filter((t) => Number.isFinite(t) && t > 0);
  return {
    dni: input.dni,
    gender: input.gender,
    age: input.birthDate ? computeAge(input.birthDate, input.today, 'EXACT_DATE') : null,
    best50Ms: times.length ? Math.min(...times) : null,
    average50Ms: times.length ? mean(times) : null,
    passes50: times.length,
  };
}

export interface RankingPosition {
  position: number;
  total: number;
  /** A qué % de los demás supera (null si es el único). */
  beatsPercent: number | null;
}

export interface RankingMetric {
  /** Posición del nadador (null si no tiene datos suficientes para esta métrica). */
  overall: RankingPosition | null;
  group: RankingPosition | null;
  /** Promedio de la métrica entre los nadadores de su grupo de edad (incluido él). */
  groupAverageMs: number | null;
}

export interface SwimmerRanking {
  ageGroup: { value: string; label: string } | null;
  swimmersInGroup: number;
  best50: RankingMetric;
  average50: RankingMetric;
}

function positionOf(subject: number, others: number[]): RankingPosition {
  const total = others.length;
  const position = 1 + others.filter((v) => v < subject).length;
  const worse = others.filter((v) => v > subject).length;
  return { position, total, beatsPercent: total > 1 ? Math.round((worse / (total - 1)) * 100) : null };
}

function metric(
  subject: RankingRow,
  rows: RankingRow[],
  valueOf: (row: RankingRow) => number | null,
  groupValue: string | null,
): RankingMetric {
  const mine = valueOf(subject);
  if (mine === null) return { overall: null, group: null, groupAverageMs: null };
  const eligible = rows.filter((r) => valueOf(r) !== null);
  const inGroup = groupValue === null ? [] : eligible.filter((r) => ageGroupOf(r.age)?.value === groupValue);
  const groupValues = inGroup.map((r) => valueOf(r) as number);
  return {
    overall: positionOf(mine, eligible.map((r) => valueOf(r) as number)),
    group: groupValue === null ? null : positionOf(mine, groupValues),
    groupAverageMs: groupValues.length ? mean(groupValues) : null,
  };
}

/** Ubica a un nadador entre todos (mejor y promedio de 50 m) y dentro de su grupo de edad. */
export function rankSwimmer(rows: RankingRow[], dni: string): SwimmerRanking | null {
  const subject = rows.find((r) => r.dni === dni);
  if (!subject) return null;
  const group = ageGroupOf(subject.age);
  const average = (row: RankingRow) => (row.passes50 >= MIN_PASSES_FOR_AVERAGE_RANKING ? row.average50Ms : null);
  return {
    ageGroup: group ? { value: group.value, label: group.label } : null,
    swimmersInGroup: group ? rows.filter((r) => ageGroupOf(r.age)?.value === group.value).length : 0,
    best50: metric(subject, rows, (r) => r.best50Ms, group?.value ?? null),
    average50: metric(subject, rows, average, group?.value ?? null),
  };
}

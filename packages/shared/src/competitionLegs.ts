import { MAIN_LEG_DISTANCE } from './swimmerStats.js';

/**
 * Pasadas de una competencia: cada posta, promedio por nadador y ranking.
 * Los tiempos de distinta distancia no se mezclan.
 */

export interface CompetitionLegInput {
  teamName: string;
  swimmerName: string;
  /** Solo para marcar la fila propia; no se expone al cliente. */
  swimmerDni: string;
  legNumber: number;
  distanceMeters: number;
  timeMs: number;
}

export interface CompetitionLegRow {
  swimmerName: string;
  teamName: string;
  legNumber: number;
  distanceMeters: number;
  timeMs: number;
  mine: boolean;
}

export interface CompetitionSwimmerSummary {
  swimmerName: string;
  passes: number;
  bestMs: number;
  averageMs: number;
  worstMs: number;
  rankByAverage: number;
  rankByBest: number;
  mine: boolean;
}

export interface CompetitionLegsView {
  competitionId: string;
  competitionName: string;
  competitionDate: string;
  distances: number[];
  defaultDistance: number | null;
  legs: CompetitionLegRow[];
  summaries: CompetitionSwimmerSummary[];
}

function mean(values: number[]): number {
  return Math.round(values.reduce((acc, v) => acc + v, 0) / values.length);
}

/** Puesto de competencia: empate comparte puesto y el siguiente salta (1, 2, 2, 4). Menor tiempo, mejor puesto. */
export function rankByTime(values: number[]): number[] {
  const order = values.map((value, index) => ({ value, index })).sort((a, b) => a.value - b.value);
  const ranks = new Array<number>(values.length);
  let i = 0;
  while (i < order.length) {
    let j = i + 1;
    while (j < order.length && order[j].value === order[i].value) j += 1;
    const rank = i + 1;
    for (let k = i; k < j; k++) ranks[order[k].index] = rank;
    i = j;
  }
  return ranks;
}

export function defaultLegDistance(distances: number[], counts: Record<number, number>): number | null {
  if (distances.length === 0) return null;
  if (distances.includes(MAIN_LEG_DISTANCE)) return MAIN_LEG_DISTANCE;
  return [...distances].sort((a, b) => (counts[b] ?? 0) - (counts[a] ?? 0) || a - b)[0];
}

/** Arma la vista de una distancia. `viewerDni` marca las filas propias (null para el organizador). */
export function buildCompetitionLegsView(input: {
  competitionId: string;
  competitionName: string;
  competitionDate: string;
  legs: CompetitionLegInput[];
  distanceMeters: number | null;
  viewerDni: string | null;
}): CompetitionLegsView {
  const valid = input.legs.filter((l) => Number.isFinite(l.timeMs) && l.timeMs > 0 && l.distanceMeters > 0);
  const counts: Record<number, number> = {};
  for (const leg of valid) counts[leg.distanceMeters] = (counts[leg.distanceMeters] ?? 0) + 1;
  const distances = Object.keys(counts)
    .map(Number)
    .sort((a, b) => {
      if (a === MAIN_LEG_DISTANCE) return -1;
      if (b === MAIN_LEG_DISTANCE) return 1;
      return (counts[b] ?? 0) - (counts[a] ?? 0) || a - b;
    });
  const distance = input.distanceMeters && distances.includes(input.distanceMeters)
    ? input.distanceMeters
    : defaultLegDistance(distances, counts);

  const ofDistance = distance === null ? [] : valid.filter((l) => l.distanceMeters === distance);
  const legs: CompetitionLegRow[] = [...ofDistance]
    .sort((a, b) => a.teamName.localeCompare(b.teamName, 'es') || a.legNumber - b.legNumber)
    .map((l) => ({
      swimmerName: l.swimmerName,
      teamName: l.teamName,
      legNumber: l.legNumber,
      distanceMeters: l.distanceMeters,
      timeMs: l.timeMs,
      mine: Boolean(input.viewerDni) && l.swimmerDni === input.viewerDni,
    }));

  const bySwimmer = new Map<string, CompetitionLegInput[]>();
  for (const leg of ofDistance) {
    const list = bySwimmer.get(leg.swimmerDni);
    if (list) list.push(leg);
    else bySwimmer.set(leg.swimmerDni, [leg]);
  }
  const summaries: CompetitionSwimmerSummary[] = [...bySwimmer.entries()].map(([dni, list]) => {
    const times = list.map((l) => l.timeMs);
    return {
      swimmerName: list[0].swimmerName,
      passes: times.length,
      bestMs: Math.min(...times),
      averageMs: mean(times),
      worstMs: Math.max(...times),
      rankByAverage: 0,
      rankByBest: 0,
      mine: Boolean(input.viewerDni) && dni === input.viewerDni,
    };
  });
  const avgRanks = rankByTime(summaries.map((s) => s.averageMs));
  const bestRanks = rankByTime(summaries.map((s) => s.bestMs));
  summaries.forEach((s, i) => {
    s.rankByAverage = avgRanks[i];
    s.rankByBest = bestRanks[i];
  });
  summaries.sort((a, b) => a.rankByAverage - b.rankByAverage || a.swimmerName.localeCompare(b.swimmerName, 'es'));

  return {
    competitionId: input.competitionId,
    competitionName: input.competitionName,
    competitionDate: input.competitionDate,
    distances,
    defaultDistance: distance,
    legs,
    summaries,
  };
}

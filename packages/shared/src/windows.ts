/**
 * Ventanas horarias de la aplicación. Argentina no usa horario de verano desde 2009,
 * por lo que el offset UTC-3 es fijo.
 */
const ART_OFFSET = '-03:00';

function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return date.toISOString().slice(0, 10);
}

/** Inicio (epoch ms) del día indicado en hora argentina. */
export function startOfDayART(isoDate: string): number {
  return Date.parse(`${isoDate}T00:00:00${ART_OFFSET}`);
}

/** Último milisegundo del día siguiente a la competencia (hora argentina). */
export function endOfDayAfterCompetition(competitionDate: string): number {
  return startOfDayART(addDays(competitionDate, 2)) - 1;
}

/**
 * Una competencia admite cronometraje de profesores desde el día de la competencia
 * hasta el final del día siguiente.
 */
export function isTimekeepingWindowOpen(competitionDate: string, nowMs: number): boolean {
  return nowMs >= startOfDayART(competitionDate) && nowMs <= endOfDayAfterCompetition(competitionDate);
}

/** Fecha de hoy en hora argentina (YYYY-MM-DD). */
export function todayART(nowMs: number = Date.now()): string {
  const shifted = new Date(nowMs - 3 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}

/** Momento de una competencia respecto de hoy (hora argentina): antes, el día mismo o después. */
export type CompetitionPhase = 'before' | 'live' | 'after';

export function competitionPhase(competitionDate: string, nowMs: number = Date.now()): CompetitionPhase {
  const today = todayART(nowMs);
  if (today < competitionDate) return 'before';
  return today === competitionDate ? 'live' : 'after';
}

import type { AgeCalculationMode } from './types.js';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/**
 * Calcula la edad del nadador.
 * - COMPETITION_YEAR: año de la competencia menos año de nacimiento (criterio habitual en natación máster).
 * - EXACT_DATE: años cumplidos a la fecha de la competencia.
 */
export function computeAge(
  birthDate: string,
  competitionDate: string,
  mode: AgeCalculationMode,
): number {
  const [by, bm, bd] = birthDate.split('-').map(Number);
  const [cy, cm, cd] = competitionDate.split('-').map(Number);

  const yearDiff = cy - by;
  if (mode === 'COMPETITION_YEAR') return yearDiff;

  const hadBirthday = cm > bm || (cm === bm && cd >= bd);
  return hadBirthday ? yearDiff : yearDiff - 1;
}

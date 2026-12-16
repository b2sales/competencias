/**
 * Código de ingreso de cronometristas por competencia.
 * Formato: hasta 4 letras/dígitos del nombre de la competencia + 6 dígitos (máx. 10 caracteres; los códigos viejos de 4 dígitos siguen sirviendo).
 * No distingue mayúsculas de minúsculas: se guarda y se compara siempre en mayúsculas.
 */

export const TIMEKEEPER_CODE_MAX_LENGTH = 10;
const PREFIX_LENGTH = 4;
const DEFAULT_PREFIX = 'COMP';

/** Pasa a mayúsculas y deja solo letras y dígitos (sin tildes, espacios ni símbolos). */
export function normalizeTimekeeperCode(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, TIMEKEEPER_CODE_MAX_LENGTH);
}

/**
 * Genera un código a partir del nombre de la competencia.
 * `random` devuelve un número en [0, 1) (inyectable para tests).
 */
export function generateTimekeeperCode(competitionName: string, random: () => number = Math.random): string {
  const prefix = normalizeTimekeeperCode(competitionName).slice(0, PREFIX_LENGTH) || DEFAULT_PREFIX;
  const number = 100_000 + Math.floor(random() * 900_000);
  return `${prefix}${number}`;
}

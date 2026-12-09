/**
 * Utilidades de tiempos de natación.
 * Acepta entradas como "25.43", "1:05.20", "1:05,2" y las convierte a milisegundos.
 */

const TIME_PATTERN = /^(?:(\d{1,2}):)?(\d{1,3})(?:[.,](\d{1,3}))?$/;

export function parseSwimTime(input: string | null | undefined): number | null {
  if (input === null || input === undefined) return null;
  const value = input.trim();
  if (!value) return null;

  const match = value.match(TIME_PATTERN);
  if (!match) return null;

  const [, minutesRaw, secondsRaw, fractionRaw] = match;
  const minutes = minutesRaw ? parseInt(minutesRaw, 10) : 0;
  const seconds = parseInt(secondsRaw, 10);

  if (seconds >= 60 && minutesRaw !== undefined) return null;
  if (minutes > 59) return null;

  const fraction = fractionRaw ? Math.round(parseFloat(`0.${fractionRaw}`) * 1000) : 0;
  return minutes * 60_000 + seconds * 1000 + fraction;
}

/** Formatea milisegundos como m:ss.cc (o ss.cc si es menor a un minuto). */
export function formatSwimTime(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '—';
  const totalCentis = Math.round(ms / 10);
  const centis = totalCentis % 100;
  const totalSeconds = Math.floor(totalCentis / 100);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60);
  const ss = seconds.toString().padStart(2, '0');
  const cc = centis.toString().padStart(2, '0');
  return minutes > 0 ? `${minutes}:${ss}.${cc}` : `${seconds}.${cc}`;
}

/** Formatea un cronómetro en vivo con precisión de centésimas: mm:ss.cc o h:mm:ss.cc. */
export function formatStopwatch(ms: number): string {
  const safe = Math.max(0, Math.floor(ms));
  const centis = Math.floor((safe % 1000) / 10);
  const totalSeconds = Math.floor(safe / 1000);
  const seconds = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const minutes = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);
  const cc = centis.toString().padStart(2, '0');
  const ss = seconds.toString().padStart(2, '0');
  const mm = minutes.toString().padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}.${cc}` : `${mm}:${ss}.${cc}`;
}

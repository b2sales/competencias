import { incrementCounter } from './db.js';
import { tooManyRequests } from './http.js';

/** Pura: ventana fija a la que pertenece el momento `now`. */
export function windowIndex(now: number, windowMs: number): number {
  return Math.floor(now / windowMs);
}

/**
 * Límite de pedidos por clave (por ejemplo, una IP) en ventanas fijas.
 * Responde 429 al pasar `max` pedidos en la ventana. Los contadores se borran solos (TTL).
 */
export async function rateLimit(
  bucket: string,
  key: string,
  max: number,
  windowMs: number,
  now: number = Date.now(),
): Promise<void> {
  const index = windowIndex(now, windowMs);
  const ttl = Math.ceil(((index + 1) * windowMs) / 1000) + 3600;
  const count = await incrementCounter(`RATE#${bucket}#${key}`, `W#${index}`, ttl);
  if (count > max) throw tooManyRequests('Demasiados pedidos. Esperá unos minutos y probá de nuevo.');
}

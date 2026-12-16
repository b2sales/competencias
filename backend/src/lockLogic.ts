import type { LiveTeamState, TimekeeperInfo } from '@competencias/shared';

/**
 * Lógica pura de la reserva de equipos (un cronometrista por equipo/carril).
 * La reserva es un "lease": vence sola si el celular deja de mandar latidos.
 */

/**
 * Cuánto dura la reserva sin latidos (el celular manda uno cada ~10 s).
 * Son 2 minutos para aguantar una pantalla que se apaga un rato sin que otra persona se quede con el equipo.
 */
export const LOCK_LEASE_MS = 120_000;

export const EMPTY_LIVE: LiveTeamState = { postaElapsedMs: null, legElapsedMs: null, closed: false };

export interface TeamLock {
  sessionId: string;
  firstName: string;
  lastName: string;
  claimedAt: number;
  expiresAt: number;
  live: LiveTeamState;
  /** Momento (ms, hora del servidor) en que se publicó `live`. */
  liveUpdatedAt: number;
}

export function isLockActive(lock: TeamLock | null | undefined, now: number): lock is TeamLock {
  return Boolean(lock) && (lock as TeamLock).expiresAt > now;
}

export type ClaimAction = 'acquire' | 'renew' | 'busy';

/**
 * Decide qué pasa cuando `sessionId` pide el equipo:
 * - sin reserva, vencida o de otra persona con `force`: la toma (`acquire`);
 * - ya es suya: la renueva (`renew`);
 * - la tiene otra persona vigente: `busy` (queda en solo lectura).
 */
export function decideClaim(
  current: TeamLock | null | undefined,
  sessionId: string,
  now: number,
  force = false,
): ClaimAction {
  if (!current) return 'acquire';
  if (current.sessionId === sessionId) return 'renew';
  if (!isLockActive(current, now)) return 'acquire';
  return force ? 'acquire' : 'busy';
}

/** Cuánto hace (ms) que se publicó el estado en vivo, para que el cliente ajuste su reloj. */
export function liveAgeMs(lock: Pick<TeamLock, 'liveUpdatedAt'>, now: number): number {
  return Math.max(0, now - lock.liveUpdatedAt);
}

/* ------------------------- Quién cronometró ----------------------------- */

function personKey(info: TimekeeperInfo): string {
  return `${info.organizerEmail ?? ''}|${info.firstName} ${info.lastName}`.trim().toLowerCase();
}

function sameTimekeeper(a: TimekeeperInfo, b: TimekeeperInfo): boolean {
  return personKey(a) === personKey(b);
}

/** Suma a quien cronometró al historial del equipo, sin repetir a la misma persona (aunque reingrese). */
export function mergeTimekeepers(existing: TimekeeperInfo[] | undefined, by: TimekeeperInfo): TimekeeperInfo[] {
  const list = existing ?? [];
  return list.some((item) => sameTimekeeper(item, by)) ? list : [...list, by];
}

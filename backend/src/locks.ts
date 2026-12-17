import type { LiveTeamState } from '@competencias/shared';
import { deleteItem, getItem, putItem, putItemIf, queryPartition } from './db.js';
import { keys, prefixes } from './keys.js';
import { conflict } from './http.js';
import { blockingAssignee, loadAssignments } from './timekeeperApproval.js';
import type { TimekeeperSession } from './auth.js';
import {
  EMPTY_LIVE,
  LOCK_LEASE_MS,
  decideClaim,
  effectiveForce,
  isLockActive,
  liveAgeMs,
  type TeamLock,
} from './lockLogic.js';

/** Reserva de equipos en DynamoDB. La lógica de decisión vive en lockLogic.ts. */

function toLock(item: Record<string, any> | null): TeamLock | null {
  if (!item) return null;
  return {
    sessionId: item.sessionId,
    firstName: item.firstName,
    lastName: item.lastName,
    claimedAt: item.claimedAt,
    expiresAt: item.expiresAt,
    live: { ...EMPTY_LIVE, ...(item.live ?? {}) },
    liveUpdatedAt: item.liveUpdatedAt ?? item.claimedAt,
  };
}

export async function loadLock(compId: string, teamId: string): Promise<TeamLock | null> {
  const k = keys.teamLock(compId, teamId);
  return toLock(await getItem(k.PK, k.SK));
}

/** Reservas vigentes de la competencia con todo su detalle, por equipo. */
export async function loadActiveLockMap(compId: string, now: number = Date.now()): Promise<Map<string, TeamLock>> {
  const items = await queryPartition(keys.competitionPrefix(compId), prefixes.lock);
  const map = new Map<string, TeamLock>();
  for (const item of items) {
    const lock = toLock(item);
    if (isLockActive(lock, now)) map.set((item.SK as string).slice(prefixes.lock.length), lock);
  }
  return map;
}

/** Reservas vigentes de la competencia, por equipo. */
export async function loadActiveLocks(
  compId: string,
  now: number = Date.now(),
): Promise<{ teamId: string; firstName: string; lastName: string; sessionId: string }[]> {
  const items = await queryPartition(keys.competitionPrefix(compId), prefixes.lock);
  return items
    .map((item) => ({ teamId: (item.SK as string).slice(prefixes.lock.length), lock: toLock(item) }))
    .filter((entry): entry is { teamId: string; lock: TeamLock } => isLockActive(entry.lock, now))
    .map(({ teamId, lock }) => ({
      teamId,
      firstName: lock.firstName,
      lastName: lock.lastName,
      sessionId: lock.sessionId,
    }));
}

/** Datos del titular que se muestran a los demás (nunca el sessionId completo). */
export function holderView(lock: TeamLock) {
  return { firstName: lock.firstName, lastName: lock.lastName };
}

export type ClaimResult =
  | { mode: 'write'; takenOver: boolean; live: LiveTeamState; liveAgeMs: number; serverNow: number }
  | { mode: 'readonly'; holder: { firstName: string; lastName: string }; serverNow: number };

/**
 * Toma o renueva la reserva del equipo. Si `live` viene informado, publica el estado en vivo;
 * si no, conserva el anterior (así quien toma el control hereda el reloj del anterior).
 */
export async function claimTeam(
  compId: string,
  teamId: string,
  session: TimekeeperSession,
  options: { force?: boolean; live?: LiveTeamState; now?: number } = {},
): Promise<ClaimResult> {
  const now = options.now ?? Date.now();
  // Equipo asignado a otra persona: solo ella (o el organizador) lo cronometra; el resto lo mira.
  const owner = blockingAssignee(await loadAssignments(compId, now), teamId, session.sessionId);
  if (owner) {
    return { mode: 'readonly', holder: { firstName: owner.firstName, lastName: owner.lastName }, serverNow: now };
  }
  const k = keys.teamLock(compId, teamId);
  const current = await loadLock(compId, teamId);
  const force = effectiveForce(current, now, options.force);
  const action = decideClaim(current, session.sessionId, now, force);
  if (action === 'busy') {
    return { mode: 'readonly', holder: holderView(current!), serverNow: now };
  }

  const live = options.live ?? current?.live ?? EMPTY_LIVE;
  const liveUpdatedAt = options.live ? now : current?.liveUpdatedAt ?? now;
  const expiresAt = now + LOCK_LEASE_MS;
  const item = {
    ...k,
    entityType: 'TEAM_LOCK',
    sessionId: session.sessionId,
    firstName: session.firstName,
    lastName: session.lastName,
    claimedAt: action === 'renew' && current ? current.claimedAt : now,
    expiresAt,
    ttl: Math.ceil(expiresAt / 1000) + 3600,
    live,
    liveUpdatedAt,
  };

  if (force) {
    await putItem(item);
  } else {
    // Dos celulares pidiendo a la vez: la condición asegura que gane uno solo.
    const won = await putItemIf(
      item,
      'attribute_not_exists(PK) OR sessionId = :me OR expiresAt < :now',
      { ':me': session.sessionId, ':now': now },
    );
    if (!won) {
      const holder = await loadLock(compId, teamId);
      if (holder && isLockActive(holder, now)) {
        return { mode: 'readonly', holder: holderView(holder), serverNow: now };
      }
      // La reserva venció entre la lectura y la escritura: reintenta una vez.
      return claimTeam(compId, teamId, session, { ...options, now: Date.now() });
    }
  }

  return {
    mode: 'write',
    takenOver: action === 'acquire' && current !== null && current.sessionId !== session.sessionId,
    live,
    liveAgeMs: liveAgeMs({ liveUpdatedAt }, now),
    serverNow: now,
  };
}

/**
 * Exige que el cronometrista sea quien tiene el equipo (o que esté libre, y entonces lo toma).
 * Si lo tiene otra persona, responde 409 con su nombre.
 */
export async function ensureLockOwner(
  compId: string,
  teamId: string,
  session: TimekeeperSession,
): Promise<void> {
  const result = await claimTeam(compId, teamId, session);
  if (result.mode === 'readonly') {
    throw conflict(
      `Este equipo lo está cronometrando ${result.holder.firstName} ${result.holder.lastName}. Estás en solo lectura.`,
    );
  }
}

/** Libera la reserva si es de esta sesión. */
export async function releaseTeam(compId: string, teamId: string, session: TimekeeperSession): Promise<void> {
  const current = await loadLock(compId, teamId);
  if (current && current.sessionId === session.sessionId) {
    const k = keys.teamLock(compId, teamId);
    await deleteItem(k.PK, k.SK);
  }
}

/** Libera todas las reservas de una sesión (cuando el organizador la expulsa). Devuelve los equipos liberados. */
export async function releaseAllOfSession(compId: string, sessionId: string): Promise<string[]> {
  const locks = await loadActiveLocks(compId);
  const mine = locks.filter((lock) => lock.sessionId === sessionId);
  await Promise.all(mine.map((lock) => forceReleaseTeam(compId, lock.teamId)));
  return mine.map((lock) => lock.teamId);
}

/** Liberación forzada por el organizador. */
export async function forceReleaseTeam(compId: string, teamId: string): Promise<void> {
  const k = keys.teamLock(compId, teamId);
  await deleteItem(k.PK, k.SK);
}

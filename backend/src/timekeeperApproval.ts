import type { TimekeeperApprovalStatus, TimekeeperRequest } from '@competencias/shared';
import { getItem, putItemIf, queryPartition, updateFields } from './db.js';
import { keys, prefixes } from './keys.js';
import { forbidden, notFound } from './http.js';
import type { TimekeeperSession } from './auth.js';

/**
 * Aprobación de cronometristas. El código de la competencia solo sirve para pedir ingreso:
 * hasta que el organizador aprueba el nombre, la sesión no puede ver ni tocar nada.
 */

const CACHE_TTL_MS = 5_000;
const cache = new Map<string, { status: TimekeeperApprovalStatus; at: number }>();

/** Pura: ¿puede cronometrar con este estado? */
export function canTimekeep(status: TimekeeperApprovalStatus | null | undefined): boolean {
  return status === 'APPROVED';
}

/** Pura: mensaje para quien todavía no puede cronometrar. */
export function approvalMessage(status: TimekeeperApprovalStatus): string {
  return status === 'REVOKED'
    ? 'El organizador te quitó el acceso al cronometraje. Hablá con él si fue un error.'
    : 'Esperá a que el organizador apruebe tu ingreso para empezar a cronometrar.';
}

function cacheKey(competitionId: string, sessionId: string): string {
  return `${competitionId}|${sessionId}`;
}

/**
 * Estado de la sesión. Si todavía no hay registro (por ejemplo, sesiones anteriores a esta función)
 * lo crea como PENDING, así el organizador la ve en la lista.
 */
export async function getApprovalStatus(
  competitionId: string,
  session: TimekeeperSession,
  now: number = Date.now(),
): Promise<TimekeeperApprovalStatus> {
  const ck = cacheKey(competitionId, session.sessionId);
  const cached = cache.get(ck);
  if (cached && now - cached.at < CACHE_TTL_MS) return cached.status;

  const k = keys.timekeeperApproval(competitionId, session.sessionId);
  let item = await getItem(k.PK, k.SK);
  if (!item) {
    const created = await putItemIf(
      {
        ...k,
        entityType: 'TK_APPROVAL',
        sessionId: session.sessionId,
        firstName: session.firstName,
        lastName: session.lastName,
        status: 'PENDING',
        requestedAt: new Date(now).toISOString(),
      },
      'attribute_not_exists(PK)',
    );
    item = created ? { PK: k.PK, SK: k.SK, status: 'PENDING' } : await getItem(k.PK, k.SK);
  }
  const status = ((item?.status as TimekeeperApprovalStatus | undefined) ?? 'PENDING');
  cache.set(ck, { status, at: now });
  return status;
}

/** Exige que el organizador haya aprobado a esta sesión; si no, responde 403. */
export async function assertApproved(competitionId: string, session: TimekeeperSession): Promise<void> {
  const status = await getApprovalStatus(competitionId, session);
  if (!canTimekeep(status)) throw forbidden(approvalMessage(status));
}

/** Solicitudes de la competencia, las pendientes primero. */
export async function listTimekeeperRequests(competitionId: string): Promise<TimekeeperRequest[]> {
  const items = await queryPartition(keys.competitionPrefix(competitionId), prefixes.timekeeperApproval);
  const order: Record<TimekeeperApprovalStatus, number> = { PENDING: 0, APPROVED: 1, REVOKED: 2 };
  return items
    .map((item) => ({
      sessionId: item.sessionId as string,
      firstName: item.firstName as string,
      lastName: item.lastName as string,
      status: item.status as TimekeeperApprovalStatus,
      requestedAt: item.requestedAt as string,
      decidedAt: item.decidedAt as string | undefined,
    }))
    .sort((a, b) => order[a.status] - order[b.status] || a.requestedAt.localeCompare(b.requestedAt));
}

/** Aprueba o revoca a una sesión. Falla con 404 si esa persona nunca pidió ingreso. */
export async function decideApproval(
  competitionId: string,
  sessionId: string,
  status: Exclude<TimekeeperApprovalStatus, 'PENDING'>,
): Promise<void> {
  const k = keys.timekeeperApproval(competitionId, sessionId);
  const item = await getItem(k.PK, k.SK);
  if (!item) throw notFound('Esa persona no pidió ingreso');
  await updateFields(k.PK, k.SK, { status, decidedAt: new Date().toISOString() });
  cache.delete(cacheKey(competitionId, sessionId));
}

/** Solo para tests. */
export function clearApprovalCache(): void {
  cache.clear();
}

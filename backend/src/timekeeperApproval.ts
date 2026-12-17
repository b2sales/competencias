import type { TimekeeperApprovalStatus, TimekeeperRequest } from '@competencias/shared';
import { getItem, putItemIf, queryPartition, updateFields } from './db.js';
import { keys, prefixes } from './keys.js';
import { forbidden, notFound, unprocessable } from './http.js';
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

/** Estado con el que se crea la solicitud de una sesión nueva: una competencia externa aprueba sola. */
export function initialApprovalStatus(competition: { external?: boolean } | null | undefined): TimekeeperApprovalStatus {
  return competition?.external ? 'APPROVED' : 'PENDING';
}

/**
 * Estado de la sesión. Si todavía no hay registro (por ejemplo, sesiones anteriores a esta función)
 * lo crea como PENDING, así el organizador la ve en la lista. En una competencia externa (`autoApprove`)
 * se crea como APPROVED; si el organizador la revoca después, sigue revocada.
 */
export async function getApprovalStatus(
  competitionId: string,
  session: TimekeeperSession,
  now: number = Date.now(),
  autoApprove = false,
): Promise<TimekeeperApprovalStatus> {
  const ck = cacheKey(competitionId, session.sessionId);
  const cached = cache.get(ck);
  if (cached && now - cached.at < CACHE_TTL_MS) return cached.status;

  const k = keys.timekeeperApproval(competitionId, session.sessionId);
  let item = await getItem(k.PK, k.SK);
  if (!item) {
    const initial = initialApprovalStatus({ external: autoApprove });
    const created = await putItemIf(
      {
        ...k,
        entityType: 'TK_APPROVAL',
        sessionId: session.sessionId,
        firstName: session.firstName,
        lastName: session.lastName,
        status: initial,
        requestedAt: new Date(now).toISOString(),
        ...(initial === 'APPROVED' ? { decidedAt: new Date(now).toISOString() } : {}),
      },
      'attribute_not_exists(PK)',
    );
    item = created ? { PK: k.PK, SK: k.SK, status: initial } : await getItem(k.PK, k.SK);
  }
  const status = ((item?.status as TimekeeperApprovalStatus | undefined) ?? 'PENDING');
  cache.set(ck, { status, at: now });
  return status;
}

/** Exige que el organizador haya aprobado a esta sesión; si no, responde 403. */
export async function assertApproved(
  competitionId: string,
  session: TimekeeperSession,
  autoApprove = false,
): Promise<void> {
  const status = await getApprovalStatus(competitionId, session, Date.now(), autoApprove);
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
      teamIds: ((item.teamIds as string[] | undefined) ?? []).filter(Boolean),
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
  // Quien pierde el acceso también pierde sus carriles asignados.
  await updateFields(k.PK, k.SK, {
    status,
    decidedAt: new Date().toISOString(),
    ...(status === 'REVOKED' ? { teamIds: [] } : {}),
  });
  cache.delete(cacheKey(competitionId, sessionId));
  assignmentCache.delete(competitionId);
}

/* ------------------------------ Carriles asignados ------------------------------ */

/** Persona a la que el organizador le asignó un equipo (carril). */
export interface Assignee {
  sessionId: string;
  firstName: string;
  lastName: string;
}

const assignmentCache = new Map<string, { map: Map<string, Assignee>; at: number }>();

/**
 * Pura: si el equipo está asignado a otra persona devuelve a quién (y entonces solo ella puede cronometrarlo);
 * si no está asignado o es de esta misma sesión, devuelve null.
 */
export function blockingAssignee(
  assignments: Map<string, Assignee>,
  teamId: string,
  sessionId: string,
): Assignee | null {
  const owner = assignments.get(teamId);
  return owner && owner.sessionId !== sessionId ? owner : null;
}

/**
 * Pura: nueva asignación de `teamIds` a `sessionId`. Quita esos equipos a quien los tuviera, ignora ids que ya no
 * existen y repetidos. Devuelve solo las personas cuya lista cambió.
 */
export function planAssignment(
  current: Map<string, string[]>,
  sessionId: string,
  teamIds: string[],
  validTeamIds: Set<string>,
): Map<string, string[]> {
  const wanted = [...new Set(teamIds)].filter((id) => validTeamIds.has(id));
  const wantedSet = new Set(wanted);
  const changes = new Map<string, string[]>();
  for (const [other, ids] of current) {
    if (other === sessionId) continue;
    const kept = ids.filter((id) => !wantedSet.has(id));
    if (kept.length !== ids.length) changes.set(other, kept);
  }
  const mine = current.get(sessionId) ?? [];
  if (mine.length !== wanted.length || mine.some((id, i) => id !== wanted[i])) changes.set(sessionId, wanted);
  return changes;
}

/** Equipos asignados de la competencia (de personas aprobadas), por equipo. Con caché corta. */
export async function loadAssignments(competitionId: string, now: number = Date.now()): Promise<Map<string, Assignee>> {
  const cached = assignmentCache.get(competitionId);
  if (cached && now - cached.at < CACHE_TTL_MS) return cached.map;
  const requests = await listTimekeeperRequests(competitionId);
  const map = new Map<string, Assignee>();
  for (const request of requests) {
    if (request.status !== 'APPROVED') continue;
    for (const teamId of request.teamIds) {
      map.set(teamId, { sessionId: request.sessionId, firstName: request.firstName, lastName: request.lastName });
    }
  }
  assignmentCache.set(competitionId, { map, at: now });
  return map;
}

/** Equipos asignados a esta sesión. */
export async function assignedTeamIds(competitionId: string, sessionId: string): Promise<string[]> {
  const map = await loadAssignments(competitionId);
  return [...map.entries()].filter(([, owner]) => owner.sessionId === sessionId).map(([teamId]) => teamId);
}

/**
 * El organizador asigna estos equipos a una persona aprobada (reemplaza su lista anterior).
 * Devuelve los equipos que cambiaron de manos para que el llamador libere reservas y avise.
 */
export async function assignTeams(
  competitionId: string,
  sessionId: string,
  teamIds: string[],
  validTeamIds: Set<string>,
): Promise<{ requests: TimekeeperRequest[]; touchedTeamIds: string[] }> {
  const requests = await listTimekeeperRequests(competitionId);
  const target = requests.find((r) => r.sessionId === sessionId);
  if (!target) throw notFound('Esa persona no pidió ingreso');
  if (target.status !== 'APPROVED') throw unprocessable('Primero aprobá a la persona para poder asignarle carriles');

  const current = new Map(requests.map((r) => [r.sessionId, r.teamIds]));
  const changes = planAssignment(current, sessionId, teamIds, validTeamIds);
  const touched = new Set<string>();
  for (const [id, ids] of changes) {
    const before = current.get(id) ?? [];
    for (const teamId of [...before, ...ids]) touched.add(teamId);
    const k = keys.timekeeperApproval(competitionId, id);
    await updateFields(k.PK, k.SK, { teamIds: ids });
  }
  assignmentCache.delete(competitionId);
  return { requests: await listTimekeeperRequests(competitionId), touchedTeamIds: [...touched] };
}

/** Solo para tests. */
export function clearApprovalCache(): void {
  cache.clear();
  assignmentCache.clear();
}

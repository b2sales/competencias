import {
  claimSchema,
  timekeeperTeamsSchema,
  isTimekeepingWindowOpen,
  liveStateSchema,
  type Competition,
  type TimekeeperInfo,
} from '@competencias/shared';
import { type Ctx } from './context.js';
import { loadCompetition, loadTeam, loadTeams, stripKeys } from '../domain.js';
import { getItem } from '../db.js';
import { keys } from '../keys.js';
import { conflict, forbidden, noContent, ok } from '../http.js';
import type { TimekeeperSession } from '../auth.js';
import { reorderTeam, saveLegsForTeam, timekeeperView } from './competitions.js';
import {
  claimTeam,
  ensureLockOwner,
  forceReleaseTeam,
  releaseAllOfSession,
  holderView,
  loadActiveLocks,
  loadLock,
  releaseTeam,
} from '../locks.js';
import { isLockActive, liveAgeMs } from '../lockLogic.js';
import { loadHeats } from '../heats.js';
import { describeTeamHeat } from '../heatInfo.js';
import { issueTicket, publish } from '../realtime.js';
import {
  assertApproved,
  assignTeams,
  assignedTeamIds,
  decideApproval,
  getApprovalStatus,
  listTimekeeperRequests,
  loadAssignments,
} from '../timekeeperApproval.js';

/**
 * Control de acceso del cronometrista:
 * - el token es de esta competencia,
 * - estamos dentro de la ventana (día de la competencia + día siguiente),
 * - el organizador aprobó a esta persona (el código solo sirve para pedir ingreso).
 */
export async function assertTimekeeperAccess(
  competitionId: string,
  session: TimekeeperSession,
): Promise<Competition> {
  const competition = await assertTimekeeperSession(competitionId, session);
  await assertApproved(competition.id, session, Boolean(competition.external));
  return competition;
}

/** Igual que `assertTimekeeperAccess` pero sin exigir la aprobación (para consultar el estado de la solicitud). */
async function assertTimekeeperSession(
  competitionId: string,
  session: TimekeeperSession,
): Promise<Competition> {
  if (session.competitionId !== competitionId) {
    throw forbidden('Tu código es de otra competencia');
  }
  const competition = await loadCompetition(competitionId);
  if (!isTimekeepingWindowOpen(competition.date, Date.now())) {
    throw forbidden('El cronometraje se habilita el día de la competencia y vence al día siguiente');
  }
  return competition;
}

function timekeeperInfo(session: TimekeeperSession): TimekeeperInfo {
  return { firstName: session.firstName, lastName: session.lastName, sessionId: session.sessionId };
}

/* ----------------------------- Cronometrista ---------------------------- */

/** Estado de la solicitud de ingreso: el celular espera acá hasta que el organizador apruebe. */
export async function teacherApproval({ params, timekeeper }: Ctx) {
  const competition = await assertTimekeeperSession(params.id, timekeeper!);
  const status = await getApprovalStatus(competition.id, timekeeper!, Date.now(), Boolean(competition.external));
  const teamIds = status === 'APPROVED' ? await assignedTeamIds(competition.id, timekeeper!.sessionId) : [];
  return ok({ status, teamIds });
}

export async function teacherView({ params, timekeeper }: Ctx) {
  await assertTimekeeperAccess(params.id, timekeeper!);
  return timekeeperView(params.id);
}

/** Equipos que hoy tienen cronometrista (para mostrar "ocupado" en el selector). */
export async function teacherLocks({ params, timekeeper }: Ctx) {
  await assertTimekeeperAccess(params.id, timekeeper!);
  const locks = await loadActiveLocks(params.id);
  const assignments = [...(await loadAssignments(params.id)).entries()].map(([teamId, owner]) => ({
    teamId,
    sessionId: owner.sessionId,
    firstName: owner.firstName,
    lastName: owner.lastName,
  }));
  return ok({ locks, assignments, serverNow: Date.now() });
}

/**
 * Pide el equipo: si está libre queda reservado para esta persona (modo escritura);
 * si lo tiene otra persona, devuelve su nombre y la pantalla queda en solo lectura.
 * Con `force: true` toma el control.
 */
export async function teacherClaim({ params, body, timekeeper }: Ctx) {
  const competition = await assertTimekeeperAccess(params.id, timekeeper!);
  await loadTeam(competition.id, params.teamId);
  const { force } = claimSchema.parse(body ?? {});
  const result = await claimTeam(competition.id, params.teamId, timekeeper!, { force });
  // Quién cronometra cambió: los demás celulares y el panel se enteran enseguida.
  if (result.mode === 'write') await publish(competition.id, { type: 'locks', teamId: params.teamId });
  return ok(result);
}

/** Renueva la reserva y publica el estado en vivo del reloj. Responde 409 si perdió el equipo. */
export async function teacherHeartbeat({ params, body, timekeeper }: Ctx) {
  const competition = await assertTimekeeperAccess(params.id, timekeeper!);
  const live = liveStateSchema.parse(body ?? {});
  const result = await claimTeam(competition.id, params.teamId, timekeeper!, { live });
  if (result.mode === 'readonly') {
    throw conflict(
      `Este equipo pasó a ser cronometrado por ${result.holder.firstName} ${result.holder.lastName}. Quedaste en solo lectura.`,
    );
  }
  return ok({ mode: 'write', serverNow: result.serverNow });
}

export async function teacherRelease({ params, timekeeper }: Ctx) {
  await assertTimekeeperAccess(params.id, timekeeper!);
  await releaseTeam(params.id, params.teamId, timekeeper!);
  await publish(params.id, { type: 'locks', teamId: params.teamId });
  return noContent();
}

/**
 * Dónde corre el equipo y si su serie ya largó. El celular espera la largada con esto y,
 * cuando la serie está en marcha, deriva su reloj de `startedAt` (hora del servidor).
 */
export async function teacherHeat({ params, timekeeper }: Ctx) {
  const competition = await assertTimekeeperAccess(params.id, timekeeper!);
  return heatInfoForTeam(competition, params.teamId);
}

/** Lo mismo para el organizador: su pantalla de cronómetro sigue la largada de la serie igual que la del celular. */
export async function organizerHeat({ params }: Ctx) {
  const competition = await loadCompetition(params.id);
  return heatInfoForTeam(competition, params.teamId);
}

async function heatInfoForTeam(competition: Competition, teamId: string) {
  await loadTeam(competition.id, teamId);
  // Una externa no arma series: cada equipo se cronometra a mano.
  const heats = competition.type === 'POSTA_AMERICANA' && !competition.external ? await loadHeats(competition.id) : [];
  return ok(describeTeamHeat(competition.type, heats, teamId, Date.now()));
}

/** Ticket de un solo uso para abrir el WebSocket del cronometrista. */
export async function teacherWsTicket({ params, timekeeper }: Ctx) {
  const competition = await assertTimekeeperAccess(params.id, timekeeper!);
  const issued = await issueTicket({
    competitionId: competition.id,
    role: 'timekeeper',
    sessionId: timekeeper!.sessionId,
  });
  return ok(issued);
}

/** Vista en vivo de un equipo, para quien lo mira en solo lectura. */
export async function teacherLive({ params, timekeeper }: Ctx) {
  const competition = await assertTimekeeperAccess(params.id, timekeeper!);
  const team = await loadTeam(competition.id, params.teamId);
  const resultKey = keys.teamResult(competition.id, team.eventId, team.id);
  const [resultItem, lock] = await Promise.all([
    getItem(resultKey.PK, resultKey.SK),
    loadLock(competition.id, team.id),
  ]);
  const now = Date.now();
  const active = isLockActive(lock, now) ? lock : null;
  return ok({
    team: { ...team, members: [...team.members].sort((a, b) => a.order - b.order) },
    result: resultItem ? stripKeys(resultItem) : null,
    holder: active
      ? { ...holderView(active), isMe: active.sessionId === timekeeper!.sessionId }
      : null,
    live: active?.live ?? null,
    liveAgeMs: active ? liveAgeMs(active, now) : 0,
    serverNow: now,
  });
}

export async function teacherSetOrder({ params, body, timekeeper }: Ctx) {
  await assertTimekeeperAccess(params.id, timekeeper!);
  await ensureLockOwner(params.id, params.teamId, timekeeper!);
  const team = await reorderTeam(params.id, params.teamId, body);
  return ok({ team });
}

export async function teacherSaveLegs({ params, body, timekeeper }: Ctx) {
  await assertTimekeeperAccess(params.id, timekeeper!);
  await ensureLockOwner(params.id, params.teamId, timekeeper!);
  return saveLegsForTeam(params.id, params.teamId, body, timekeeperInfo(timekeeper!));
}

/* ---------------------------- Organizador ------------------------------- */

function organizerInfo(claims: Ctx['claims']): TimekeeperInfo {
  const email = (claims?.email as string | undefined) ?? undefined;
  return { firstName: 'Organizador', lastName: email ?? '', organizerEmail: email };
}

export function organizerView({ params }: Ctx) {
  return timekeeperView(params.id);
}

export async function organizerLocks({ params }: Ctx) {
  await loadCompetition(params.id);
  const locks = await loadActiveLocks(params.id);
  return ok({ locks, serverNow: Date.now() });
}

/** El organizador libera un equipo (por ejemplo, si un celular se quedó sin batería). */
export async function organizerReleaseLock({ params }: Ctx) {
  await loadCompetition(params.id);
  await forceReleaseTeam(params.id, params.teamId);
  await publish(params.id, { type: 'locks', teamId: params.teamId });
  return noContent();
}

export async function organizerSetOrder({ params, body }: Ctx) {
  await loadCompetition(params.id);
  const team = await reorderTeam(params.id, params.teamId, body);
  return ok({ team });
}

export function organizerSaveLegs({ params, body, claims }: Ctx) {
  return saveLegsForTeam(params.id, params.teamId, body, organizerInfo(claims));
}

/* ------------------------ Aprobación de cronometristas ------------------------ */

export async function organizerTimekeeperRequests({ params }: Ctx) {
  await loadCompetition(params.id);
  return ok({ requests: await listTimekeeperRequests(params.id) });
}

/** Aprueba a un cronometrista para que pueda reservar equipos y cargar tiempos. */
export async function organizerApproveTimekeeper({ params }: Ctx) {
  await loadCompetition(params.id);
  await decideApproval(params.id, params.sessionId, 'APPROVED');
  return ok({ requests: await listTimekeeperRequests(params.id) });
}

/** Quita el acceso (o rechaza la solicitud) y libera los equipos que tenía reservados. */
export async function organizerRevokeTimekeeper({ params }: Ctx) {
  await loadCompetition(params.id);
  await decideApproval(params.id, params.sessionId, 'REVOKED');
  const released = await releaseAllOfSession(params.id, params.sessionId);
  await Promise.all(released.map((teamId) => publish(params.id, { type: 'locks', teamId })));
  return ok({ requests: await listTimekeeperRequests(params.id) });
}

/**
 * Asigna carriles (equipos) a un cronometrista aprobado. Si alguno estaba reservado por otro celular,
 * se libera y se avisa para que las pantallas se actualicen.
 */
export async function organizerAssignTimekeeperTeams({ params, body }: Ctx) {
  await loadCompetition(params.id);
  const { teamIds } = timekeeperTeamsSchema.parse(body ?? {});
  const teams = await loadTeams(params.id);
  const result = await assignTeams(params.id, params.sessionId, teamIds, new Set(teams.map((t) => t.id)));

  const touched = new Set(result.touchedTeamIds);
  const locks = await loadActiveLocks(params.id);
  const assigned = new Set(teamIds);
  for (const lock of locks) {
    if (assigned.has(lock.teamId) && lock.sessionId !== params.sessionId) await forceReleaseTeam(params.id, lock.teamId);
  }
  await Promise.all([...touched].map((teamId) => publish(params.id, { type: 'locks', teamId })));
  return ok({ requests: result.requests });
}

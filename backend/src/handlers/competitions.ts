import { randomUUID } from 'node:crypto';
import { saveSwimmerProfile } from '../swimmerProfile.js';
import {
  competitionInputSchema,
  dniSchema,
  formatSwimTime,
  individualResultsSchema,
  legsPayloadSchema,
  parseSwimTime,
  registrationInputSchema,
  teamInputSchema,
  teamOrderSchema,
  teamPositionSchema,
  type Competition,
  type Registration,
  type Team,
  type TeamMember,
  type TeamSchedule,
  type TimekeeperInfo,
} from '@competencias/shared';
import { type Ctx } from './context.js';
import {
  applyCompetitionRules,
  assertSelectedEvents,
  buildResultsView,
  buildTeamRecord,
  deleteCompetitionCascade,
  deleteTeamWithResult,
  deriveRegistration,
  dnisTakenByOtherTeams,
  loadCompetition,
  loadRegistration,
  loadRegistrations,
  loadTeam,
  loadTeams,
  publicCompetition,
  resolvePostaEvent,
  saveIndividualResults,
  saveTeamLegs,
  saveTeamPosition,
  stripKeys,
} from '../domain.js';
import { deleteCompetitionMedia } from '../mediaStore.js';
import { deleteItem, getItem, isConditionalCheckFailed, putItem, queryGsi1, updateFields } from '../db.js';
import { gsi, keys } from '../keys.js';
import { conflict, noContent, ok, unprocessable } from '../http.js';
import { assignTimekeeperCode, removeTimekeeperCode } from '../timekeeperCodes.js';
import { loadActiveLocks } from '../locks.js';
import { loadHeats, scheduleByTeam } from '../heats.js';
import { publish } from '../realtime.js';

/* -------------------------------------------------------------------------- */
/*                                ABM Competencias                             */
/* -------------------------------------------------------------------------- */

function expectedTeamSize(competition: Competition, team: Team): number {
  if (competition.type === 'POSTA_AMERICANA') return competition.teamSize;
  const ev = competition.events.find((e) => e.id === team.eventId && e.kind === 'POSTA');
  return ev?.teamSize ?? competition.teamSize;
}

function computeCompetitionCounts(competition: Competition, registrations: Registration[], teams: Team[]) {
  const assignedDnis = new Set<string>();
  let incompleteTeams = 0;
  for (const team of teams) {
    for (const m of team.members) assignedDnis.add(m.dni);
    if (team.members.length < expectedTeamSize(competition, team)) {
      incompleteTeams++;
    }
  }
  const unassigned = registrations.filter((r) => !assignedDnis.has(r.dni)).length;
  return {
    registrations: registrations.length,
    teams: teams.length,
    unassigned,
    incompleteTeams,
  };
}

export async function listCompetitions() {
  const items = await queryGsi1(gsi.competitions);
  const competitions = await Promise.all(
    items.map(async (item) => {
      const comp = stripKeys<Competition>(item);
      const [registrations, teams] = await Promise.all([loadRegistrations(comp.id), loadTeams(comp.id)]);
      return {
        ...comp,
        counts: computeCompetitionCounts(comp, registrations, teams),
      };
    }),
  );
  return ok({ competitions });
}

export async function getCompetition({ params }: Ctx) {
  const competition = await loadCompetition(params.id);
  // Competencias anteriores al ingreso por código: se les genera el código la primera vez que se abren.
  if (!competition.timekeeperCode) {
    competition.timekeeperCode = await assignTimekeeperCode(competition);
  }
  const [registrations, teams] = await Promise.all([loadRegistrations(competition.id), loadTeams(competition.id)]);
  return ok({
    competition,
    counts: computeCompetitionCounts(competition, registrations, teams),
  });
}

export async function createCompetition({ body, claims }: Ctx) {
  const input = competitionInputSchema.parse(body);
  const id = randomUUID();
  const now = new Date().toISOString();
  const competition: Competition = {
    ...input,
    id,
    createdAt: now,
    updatedAt: now,
  };
  await putItem(
    {
      ...keys.competition(id),
      entityType: 'COMPETITION',
      GSI1PK: gsi.competitions,
      GSI1SK: `${competition.date}#${id}`,
      createdBy: claims?.email ?? claims?.sub ?? 'desconocido',
      ...competition,
    },
    { ifNotExists: true },
  );
  competition.timekeeperCode = await assignTimekeeperCode(competition);
  return ok({ competition }, 201);
}

export async function updateCompetition({ params, body }: Ctx) {
  const current = await loadCompetition(params.id);
  const input = competitionInputSchema.parse(body);

  if (current.type !== input.type) {
    const teams = await loadTeams(current.id);
    if (teams.length > 0) {
      throw conflict('No podés cambiar la modalidad: ya hay equipos armados. Eliminá los equipos primero.');
    }
  }

  // El código de cronometristas tiene su propio endpoint: el PUT no lo modifica.
  const { timekeeperIds: _legacyTimekeepers, ...currentFields } = current as Competition & { timekeeperIds?: unknown };
  const updated: Competition = {
    ...currentFields,
    ...input,
    id: current.id,
    timekeeperCode: current.timekeeperCode,
    createdAt: current.createdAt,
    updatedAt: new Date().toISOString(),
  };
  await putItem({
    ...keys.competition(current.id),
    entityType: 'COMPETITION',
    GSI1PK: gsi.competitions,
    GSI1SK: `${updated.date}#${updated.id}`,
    ...updated,
  });
  await applyCompetitionRules(updated);
  return ok({ competition: updated });
}

export async function deleteCompetition({ params }: Ctx) {
  const competition = await loadCompetition(params.id);
  await deleteCompetitionMedia(params.id);
  await deleteCompetitionCascade(params.id);
  if (competition.timekeeperCode) await removeTimekeeperCode(competition.timekeeperCode);
  return noContent();
}

/** Genera un código de ingreso nuevo para cronometristas (el anterior deja de servir). */
export async function regenerateTimekeeperCode({ params }: Ctx) {
  const competition = await loadCompetition(params.id);
  const timekeeperCode = await assignTimekeeperCode(competition);
  return ok({ timekeeperCode });
}

/* -------------------------------------------------------------------------- */
/*                                  Inscriptos                                */
/* -------------------------------------------------------------------------- */

export async function listRegistrations({ params }: Ctx) {
  const competition = await loadCompetition(params.id);
  const registrations = await loadRegistrations(competition.id);
  return ok({ registrations });
}

/** Alta manual de inscripto por el organizador (funciona incluso con inscripción cerrada). */
export async function createRegistration({ params, body }: Ctx) {
  const competition = await loadCompetition(params.id);
  const input = registrationInputSchema.parse(body);
  assertSelectedEvents(competition, input.selectedEventIds);

  const now = new Date().toISOString();
  const registration: Registration = {
    dni: input.dni,
    firstName: input.firstName,
    lastName: input.lastName,
    gender: input.gender,
    birthDate: input.birthDate,
    whatsapp: input.whatsapp,
    trainingSchedule: input.trainingSchedule,
    time50mFreeMs: parseSwimTime(input.time50mFreeTime),
    selectedEventIds: input.selectedEventIds,
    paid: input.paid ?? false,
    registeredAt: now,
    updatedAt: now,
    ...deriveRegistration(competition, input),
  };

  try {
    await putItem(
      {
        ...keys.registration(competition.id, input.dni),
        entityType: 'REGISTRATION',
        GSI1PK: gsi.swimmerPartition(input.dni),
        GSI1SK: `REG#${competition.date}#${competition.id}`,
        ...registration,
      },
      { ifNotExists: true },
    );
  } catch (error) {
    if (isConditionalCheckFailed(error)) {
      throw conflict('Ese DNI ya está inscripto en esta competencia.');
    }
    throw error;
  }

  await saveSwimmerProfile({
    dni: input.dni,
    firstName: registration.firstName,
    lastName: registration.lastName,
    gender: registration.gender,
    birthDate: registration.birthDate,
    whatsapp: registration.whatsapp ?? '',
    trainingSchedule: registration.trainingSchedule,
    time50mFreeMs: registration.time50mFreeMs,
  });

  return ok({ registration }, 201);
}

export async function updateRegistration({ params, body }: Ctx) {
  const competition = await loadCompetition(params.id);
  const dni = dniSchema.parse(params.dni);
  const existing = await loadRegistration(competition.id, dni);

  const merged = {
    firstName: existing.firstName,
    lastName: existing.lastName,
    gender: existing.gender,
    birthDate: existing.birthDate,
    whatsapp: existing.whatsapp ?? '',
    trainingSchedule: existing.trainingSchedule,
    time50mFreeTime: existing.time50mFreeMs ? formatSwimTime(existing.time50mFreeMs) : '',
    selectedEventIds: existing.selectedEventIds,
    paid: existing.paid ?? false,
    ...((body ?? {}) as Record<string, unknown>),
    dni,
  };
  const input = registrationInputSchema.parse(merged);
  assertSelectedEvents(competition, input.selectedEventIds);

  const derived = deriveRegistration(competition, input);
  const now = new Date().toISOString();
  const updated: Registration = {
    dni,
    firstName: input.firstName,
    lastName: input.lastName,
    gender: input.gender,
    birthDate: input.birthDate,
    whatsapp: input.whatsapp,
    trainingSchedule: input.trainingSchedule,
    time50mFreeMs: parseSwimTime(input.time50mFreeTime),
    selectedEventIds: input.selectedEventIds,
    paid: input.paid ?? existing.paid ?? false,
    registeredAt: existing.registeredAt,
    updatedAt: now,
    ...derived,
  };
  await putItem({
    ...keys.registration(competition.id, dni),
    entityType: 'REGISTRATION',
    GSI1PK: gsi.swimmerPartition(dni),
    GSI1SK: `REG#${competition.date}#${competition.id}`,
    ...updated,
  });
  // Mantiene el padrón global de nadadores alineado con la última edición.
  await saveSwimmerProfile({
    dni,
    firstName: updated.firstName,
    lastName: updated.lastName,
    gender: updated.gender,
    birthDate: updated.birthDate,
    whatsapp: updated.whatsapp ?? '',
    trainingSchedule: updated.trainingSchedule,
    time50mFreeMs: updated.time50mFreeMs,
  });
  await applyCompetitionRules(competition);
  return ok({ registration: updated });
}

export async function deleteRegistration({ params }: Ctx) {
  const competition = await loadCompetition(params.id);
  const teams = await loadTeams(competition.id);
  const inTeam = teams.find((t) => t.members.some((m) => m.dni === params.dni));
  if (inTeam) {
    throw conflict(`El nadador está en el equipo "${inTeam.name}". Quitalo del equipo antes de darlo de baja.`);
  }
  const k = keys.registration(competition.id, params.dni);
  await deleteItem(k.PK, k.SK);
  return noContent();
}

/* -------------------------------------------------------------------------- */
/*                                   Equipos                                  */
/* -------------------------------------------------------------------------- */

export async function listTeams({ params }: Ctx) {
  const competition = await loadCompetition(params.id);
  const teams = await loadTeams(competition.id);
  return ok({ teams });
}

export async function createTeam({ params, body }: Ctx) {
  const competition = await loadCompetition(params.id);
  const input = teamInputSchema.parse(body);
  const registrations = new Map((await loadRegistrations(competition.id)).map((r) => [r.dni, r]));
  const existingTeams = await loadTeams(competition.id);
  const team = buildTeamRecord({
    competition,
    input,
    teamId: randomUUID(),
    registrations,
    takenDnis: dnisTakenByOtherTeams(existingTeams, input.eventId),
  });
  if (!team.name || team.name === 'Equipo sin nombre') {
    team.name = `Equipo ${existingTeams.filter((t) => t.eventId === input.eventId).length + 1}`;
  }
  await putItem({
    ...keys.team(competition.id, team.id),
    entityType: 'TEAM',
    ...team,
  });
  return ok({ team }, 201);
}

export async function updateTeam({ params, body }: Ctx) {
  const competition = await loadCompetition(params.id);
  const existing = await loadTeam(competition.id, params.teamId);
  const input = teamInputSchema.parse(body);
  const registrations = new Map((await loadRegistrations(competition.id)).map((r) => [r.dni, r]));
  const allTeams = await loadTeams(competition.id);
  const team = buildTeamRecord({
    competition,
    input,
    teamId: existing.id,
    registrations,
    takenDnis: dnisTakenByOtherTeams(allTeams, input.eventId, existing.id),
    existing,
  });
  await putItem({
    ...keys.team(competition.id, team.id),
    entityType: 'TEAM',
    ...team,
  });
  await applyCompetitionRules(competition);
  return ok({ team });
}

export async function deleteTeam({ params }: Ctx) {
  const competition = await loadCompetition(params.id);
  const team = await loadTeam(competition.id, params.teamId);
  await deleteTeamWithResult(competition, team);
  await publish(competition.id, { type: 'heat' });
  return noContent();
}

/** Reordena la salida de la posta. Usado por organizador y profesor cronometrista. */
export async function reorderTeam(competitionId: string, teamId: string, body: unknown): Promise<Team> {
  const team = await loadTeam(competitionId, teamId);
  const { dnis } = teamOrderSchema.parse(body);
  const current = new Set(team.members.map((m) => m.dni));
  if (dnis.length !== current.size || dnis.some((dni) => !current.has(dni))) {
    throw unprocessable('El nuevo orden debe incluir exactamente a los integrantes del equipo');
  }
  const byDni = new Map(team.members.map((m) => [m.dni, m]));
  const members: TeamMember[] = dnis.map((dni, index) => ({ ...byDni.get(dni)!, order: index + 1 }));
  const updatedAt = new Date().toISOString();
  const k = keys.team(competitionId, teamId);
  await updateFields(k.PK, k.SK, { members, updatedAt });
  return { ...team, members, updatedAt };
}

/* -------------------------------------------------------------------------- */
/*                         Resultados y cronometraje                          */
/* -------------------------------------------------------------------------- */

export async function getResults({ params }: Ctx) {
  const competition = await loadCompetition(params.id);
  const view = await buildResultsView(competition);
  return ok({ results: view });
}

export async function putIndividualResults({ params, body }: Ctx) {
  const competition = await loadCompetition(params.id);
  const { results } = individualResultsSchema.parse(body);
  await saveIndividualResults(competition, results);
  const view = await buildResultsView(competition);
  return ok({ results: view });
}

/** Guarda el puesto oficial de un equipo cargado manualmente por el organizador. */
export async function setTeamPosition({ params, body }: Ctx) {
  const competition = await loadCompetition(params.id);
  const team = await loadTeam(competition.id, params.teamId);
  const { position } = teamPositionSchema.parse(body);
  await saveTeamPosition(competition, team, position);
  const view = await buildResultsView(competition);
  return ok({ results: view });
}

/** Guarda las pasadas de una posta. Usado por organizador y profesor cronometrista. */
export async function saveLegsForTeam(competitionId: string, teamId: string, body: unknown, by: TimekeeperInfo) {
  const competition = await loadCompetition(competitionId);
  const team = await loadTeam(competitionId, teamId);
  resolvePostaEvent(competition, team.eventId);
  const payload = legsPayloadSchema.parse(body);
  const result = await saveTeamLegs(competition, team, payload, by);

  // Al cerrar una posta (finishTimeMs cargado), actualiza el estado de la competencia
  // para que no siga figurando como "Inscripción abierta".
  if (payload.finishTimeMs != null && competition.status === 'OPEN') {
    const [teams, view] = await Promise.all([loadTeams(competitionId), buildResultsView(competition)]);
    const closedTeamIds = new Set(view.team.filter((r) => r.timeMs !== null).map((r) => r.teamId));
    const nextStatus = teams.length > 0 && teams.every((t) => closedTeamIds.has(t.id)) ? 'FINISHED' : 'CLOSED';
    const k = keys.competition(competitionId);
    await updateFields(k.PK, k.SK, { status: nextStatus, updatedAt: new Date().toISOString() });
  }

  // Avisa al panel y al monitor que cambiaron las pasadas (metros, ranking).
  await publish(competitionId, { type: 'board' }, 'viewers');
  return ok({ result });
}

/** Vista de cronometraje: datos de la competencia, equipos con salida y resultados parciales. */
export async function timekeeperView(competitionId: string) {
  const competition = await loadCompetition(competitionId);
  const teams = await loadTeams(competitionId);
  const view = await buildResultsView(competition);
  const schedules =
    competition.type === 'POSTA_AMERICANA'
      ? scheduleByTeam(await loadHeats(competitionId, new Set(teams.map((t) => t.id))))
      : new Map<string, TeamSchedule>();
  const teamsWithResults = teams
    .map((team) => ({
      ...team,
      members: [...team.members].sort((a, b) => a.order - b.order),
      result: view.team.find((r) => r.teamId === team.id) ?? null,
      schedule: schedules.get(team.id) ?? null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const locks = await loadActiveLocks(competitionId);
  return ok({ competition: publicCompetition(competition), teams: teamsWithResults, locks });
}

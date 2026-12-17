import {
  POSTA_AMERICANA_EVENT_ID,
  categoryKey,
  computeAge,
  findAgeCategory,
  findTeamAgeCategory,
  formatTeamAgeRange,
  individualGenderKey,
  rankResults,
  roundForLeg,
  teamGenderCategory,
  totalDistance,
  type Competition,
  type CompetitionEvent,
  type Gender,
  type IndividualResult,
  type Leg,
  type LegsPayload,
  type PublicCompetition,
  type Registration,
  type TimekeeperInfo,
  type Team,
  type TeamInput,
  type TeamMember,
  type TeamResult,
} from '@competencias/shared';
import { type Item, deleteItem, getItem, putItem, queryPartition, updateFields, deleteKeys } from './db.js';
import { keys, prefixes } from './keys.js';
import { mergeTimekeepers } from './lockLogic.js';
import { removeTeamFromHeats } from './heats.js';
import { conflict, notFound, unprocessable } from './http.js';

/* -------------------------------------------------------------------------- */
/*                              Lectura de datos                              */
/* -------------------------------------------------------------------------- */

const SYSTEM_FIELDS = ['PK', 'SK', 'GSI1PK', 'GSI1SK', 'entityType'] as const;

export function stripKeys<T>(item: Record<string, any>): T {
  const copy: Record<string, any> = { ...item };
  for (const field of SYSTEM_FIELDS) delete copy[field];
  return copy as T;
}

export async function loadCompetition(id: string): Promise<Competition> {
  const item = await getItem(keys.competition(id).PK, keys.competition(id).SK);
  if (!item) throw notFound('La competencia no existe');
  return stripKeys<Competition>(item);
}

export async function loadRegistrations(compId: string): Promise<Registration[]> {
  const items = await queryPartition(keys.competitionPrefix(compId), prefixes.registration);
  return items.map((item) => stripKeys<Registration>(item));
}

export async function loadRegistration(compId: string, dni: string): Promise<Registration> {
  const k = keys.registration(compId, dni);
  const item = await getItem(k.PK, k.SK);
  if (!item) throw notFound('El nadador no está inscripto en esta competencia');
  return stripKeys<Registration>(item);
}

export async function loadTeams(compId: string): Promise<Team[]> {
  const items = await queryPartition(keys.competitionPrefix(compId), prefixes.team);
  return items.map((item) => stripKeys<Team>(item));
}

export async function loadTeam(compId: string, teamId: string): Promise<Team> {
  const k = keys.team(compId, teamId);
  const item = await getItem(k.PK, k.SK);
  if (!item) throw notFound('El equipo no existe');
  return stripKeys<Team>(item);
}

export async function loadResultItems(compId: string): Promise<Item[]> {
  return queryPartition(keys.competitionPrefix(compId), prefixes.result);
}

/* -------------------------------------------------------------------------- */
/*                               Derivados                                    */
/* -------------------------------------------------------------------------- */

/** Quita lo reservado al organizador (código de cronometristas y campos viejos). */
export function publicCompetition(competition: Competition): PublicCompetition {
  const { timekeeperCode: _code, timekeeperIds: _legacy, ...rest } = competition as Competition & {
    timekeeperIds?: unknown;
  };
  return rest;
}

export function deriveRegistration(
  competition: Competition,
  registration: Pick<Registration, 'birthDate'>,
): { computedAge: number; individualCategoryId: string | null; individualCategoryName: string | null } {
  const computedAge = computeAge(
    registration.birthDate,
    competition.date,
    competition.ageCalculationMode,
  );
  const category = findAgeCategory(computedAge, competition.individualAgeCategories);
  return {
    computedAge,
    individualCategoryId: category?.id ?? null,
    individualCategoryName: category?.name ?? null,
  };
}

export interface TeamDerived {
  totalAge: number;
  ageCategoryId: string | null;
  ageCategoryName: string | null;
  genderCategory: Team['genderCategory'];
}

/** Calcula sumatoria, categoría de edad y rama por sexo (no lanza error si queda fuera de rango). */
export function deriveTeam(competition: Competition, members: TeamMember[]): TeamDerived {
  const totalAge = members.reduce((acc, m) => acc + m.age, 0);
  const ageCategory = findTeamAgeCategory(totalAge, competition.teamAgeCategories);
  return {
    totalAge,
    ageCategoryId: ageCategory?.id ?? null,
    ageCategoryName: ageCategory ? formatTeamAgeRange(ageCategory) : null,
    genderCategory: teamGenderCategory(
      members.map((m) => m.gender),
      competition.teamGenderMode,
    ),
  };
}

/** Reglas de tamaño y de posta para el evento indicado (posta americana o posta de un evento). */
export function resolvePostaEvent(
  competition: Competition,
  eventId: string,
): { eventName: string; teamSize: number; legMeters: 50 | 100; requiresSelection: boolean } {
  if (competition.type === 'POSTA_AMERICANA') {
    if (eventId !== POSTA_AMERICANA_EVENT_ID) {
      throw unprocessable('Evento inválido para una posta americana');
    }
    return {
      eventName: 'Posta americana',
      teamSize: competition.teamSize,
      legMeters: competition.postaDefaultLegMeters,
      requiresSelection: false,
    };
  }
  const event = competition.events.find((e) => e.id === eventId && e.kind === 'POSTA');
  if (!event) throw unprocessable('La posta indicada no existe en esta competencia');
  return {
    eventName: event.name,
    teamSize: event.teamSize ?? competition.teamSize,
    legMeters: event.distanceMeters === 100 ? 100 : 50,
    requiresSelection: true,
  };
}

/* -------------------------------------------------------------------------- */
/*                       Construcción y validación de equipos                 */
/* -------------------------------------------------------------------------- */

interface BuildTeamOptions {
  competition: Competition;
  input: TeamInput;
  registrations: Map<string, Registration>;
  /** DNIs ya ocupados en otros equipos de la misma prueba. */
  takenDnis: Set<string>;
}

export function buildTeamMembers(options: BuildTeamOptions): TeamMember[] {
  const { competition, input, registrations, takenDnis } = options;
  const posta = resolvePostaEvent(competition, input.eventId);

  if (input.members.length !== posta.teamSize) {
    throw unprocessable(
      `La ${posta.eventName.toLowerCase()} necesita ${posta.teamSize} integrantes (hay ${input.members.length})`,
    );
  }

  const seen = new Set<string>();
  return input.members.map((member, index) => {
    if (seen.has(member.dni)) throw unprocessable(`El DNI ${member.dni} está repetido en el equipo`);
    seen.add(member.dni);

    const registration = registrations.get(member.dni);
    if (!registration) throw unprocessable(`El DNI ${member.dni} no está inscripto en la competencia`);
    if (takenDnis.has(member.dni)) {
      throw conflict(`${registration.firstName} ${registration.lastName} ya está en otro equipo de esta prueba`);
    }
    if (posta.requiresSelection && !registration.selectedEventIds.includes(input.eventId)) {
      throw unprocessable(
        `${registration.firstName} ${registration.lastName} no se anotó a la ${posta.eventName.toLowerCase()}`,
      );
    }

    return {
      dni: registration.dni,
      firstName: registration.firstName,
      lastName: registration.lastName,
      gender: registration.gender,
      age: deriveRegistration(competition, registration).computedAge,
      order: index + 1,
      legMeters: member.legMeters ?? posta.legMeters,
      time50mFreeMs: registration.time50mFreeMs,
    };
  });
}

/** Valida y arma un equipo nuevo o editado. Lanza 422 si no cumple las reglas. */
export function buildTeamRecord(
  options: BuildTeamOptions & { teamId: string; existing?: Team },
): Team {
  const { competition, input, teamId, existing } = options;
  const members = buildTeamMembers(options);
  const derived = deriveTeam(competition, members);

  if (competition.teamAgeCategories.length > 0 && !derived.ageCategoryId) {
    throw unprocessable(
      `La sumatoria de edades (${derived.totalAge}) no entra en ninguna categoría de posta configurada`,
    );
  }

  const now = new Date().toISOString();
  return {
    id: teamId,
    name: input.name?.trim() || existing?.name || 'Equipo sin nombre',
    eventId: input.eventId,
    members,
    ...derived,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
}

/** Garantiza que un DNI no esté en más de un equipo de la misma prueba. */
export function dnisTakenByOtherTeams(teams: Team[], eventId: string, excludeTeamId?: string): Set<string> {
  const taken = new Set<string>();
  for (const team of teams) {
    if (team.eventId !== eventId || team.id === excludeTeamId) continue;
    for (const member of team.members) taken.add(member.dni);
  }
  return taken;
}

/** Valida que las pruebas elegidas por el nadador existan en la competencia. */
export function assertSelectedEvents(competition: Competition, selected: string[]): void {
  if (selected.length === 0) return;
  if (competition.type === 'POSTA_AMERICANA') {
    throw unprocessable('Esta competencia es solo posta americana: no hay pruebas para elegir');
  }
  for (const id of selected) {
    if (!competition.events.some((e) => e.id === id)) {
      throw unprocessable(`La prueba ${id} no existe en esta competencia`);
    }
  }
}

/* -------------------------------------------------------------------------- */
/*                     Reglas globales (al cambiar categorías)                */
/* -------------------------------------------------------------------------- */

/**
 * Recalcula edades y categorías de inscriptos, equipos y categorías guardadas en resultados.
 * Se ejecuta después de cada alta/edición de competencia o de inscriptos.
 */
export async function applyCompetitionRules(competition: Competition): Promise<void> {
  const registrations = await loadRegistrations(competition.id);
  const byDni = new Map<string, Registration>();

  for (const registration of registrations) {
    byDni.set(registration.dni, registration);
    const derived = deriveRegistration(competition, registration);
    if (
      derived.computedAge !== registration.computedAge ||
      derived.individualCategoryId !== registration.individualCategoryId ||
      derived.individualCategoryName !== registration.individualCategoryName
    ) {
      const k = keys.registration(competition.id, registration.dni);
      await updateFields(k.PK, k.SK, { ...derived, updatedAt: new Date().toISOString() });
      Object.assign(registration, derived);
    }
  }

  const teams = await loadTeams(competition.id);
  for (const team of teams) {
    const members: TeamMember[] = team.members.map((member) => {
      const registration = byDni.get(member.dni);
      if (!registration) return member;
      return {
        ...member,
        firstName: registration.firstName,
        lastName: registration.lastName,
        gender: registration.gender,
        age: deriveRegistration(competition, registration).computedAge,
        time50mFreeMs: registration.time50mFreeMs,
      };
    });
    const derived = deriveTeam(competition, members);
    const k = keys.team(competition.id, team.id);
    await updateFields(k.PK, k.SK, { members, ...derived, updatedAt: new Date().toISOString() });
  }

  const resultItems = await loadResultItems(competition.id);
  for (const item of resultItems) {
    if (item.SK.startsWith(prefixes.individualResult)) {
      const registration = byDni.get(item.dni);
      if (!registration) continue;
      const snapshot = {
        ageCategoryId: registration.individualCategoryId,
        ageCategoryName: registration.individualCategoryName,
        genderCategory: individualGenderKey(registration.gender, competition.individualSplitByGender),
      };
      await updateFields(item.PK, item.SK, { categorySnapshot: snapshot });
    }
  }
  const freshTeams = await loadTeams(competition.id);
  for (const team of freshTeams) {
    const resultKey = keys.teamResult(competition.id, team.eventId, team.id);
    const existing = await getItem(resultKey.PK, resultKey.SK);
    if (!existing) continue;
    await updateFields(resultKey.PK, resultKey.SK, {
      categorySnapshot: {
        ageCategoryId: team.ageCategoryId,
        ageCategoryName: team.ageCategoryName,
        genderCategory: team.genderCategory,
      },
      teamName: team.name,
      members: team.members.map(memberSummary),
    });
  }
}

function memberSummary(member: TeamMember) {
  return {
    dni: member.dni,
    firstName: member.firstName,
    lastName: member.lastName,
    gender: member.gender,
    age: member.age,
    legMeters: member.legMeters,
  };
}

/* -------------------------------------------------------------------------- */
/*                                 Resultados                                 */
/* -------------------------------------------------------------------------- */

export interface ResultsView {
  individual: (IndividualResult & { swimmerName: string; eventName: string })[];
  team: (TeamResult & { teamName: string; eventName: string; members: TeamMember[] })[];
}

/** Arma la vista de resultados con posiciones calculadas (general y por categoría). */
/** La posta fue cerrada por el cronometrista (se cargó el tiempo final). */
export function isTeamResultClosed(item: Record<string, unknown>): boolean {
  return item.closed === true;
}

export async function buildResultsView(competition: Competition): Promise<ResultsView> {
  const items = await loadResultItems(competition.id);
  const registrations = new Map((await loadRegistrations(competition.id)).map((r) => [r.dni, r]));
  const teams = new Map((await loadTeams(competition.id)).map((t) => [t.id, t]));
  const eventName = (eventId: string) =>
    eventId === POSTA_AMERICANA_EVENT_ID
      ? 'Posta americana'
      : competition.events.find((e) => e.id === eventId)?.name ?? eventId;

  const individualItems = items.filter((i) => i.SK.startsWith(prefixes.individualResult));
  const teamItems = items.filter((i) => i.SK.startsWith(prefixes.teamResult));

  const individualRanks = rankByEvent(
    individualItems.map((item) => ({
      id: `${item.eventId}|${item.dni}`,
      eventId: item.eventId as string,
      categoryKey: categoryKey(
        item.categorySnapshot?.ageCategoryId ?? null,
        item.categorySnapshot?.genderCategory ?? 'UNICA',
      ),
      status: item.status,
      rank: [item.timeMs ?? Number.MAX_SAFE_INTEGER],
    })),
  );

  const teamRanks = rankByEvent(
    teamItems.map((item) => ({
      id: `${item.eventId}|${item.teamId}`,
      eventId: item.eventId as string,
      categoryKey: categoryKey(
        item.categorySnapshot?.ageCategoryId ?? null,
        item.categorySnapshot?.genderCategory ?? 'UNICA',
      ),
      status: item.status,
      rank: [-(item.distanceMeters ?? 0), item.timeMs ?? Number.MAX_SAFE_INTEGER],
    })),
  );

  const individual = individualItems.map((item) => {
    const rank = individualRanks[`${item.eventId}|${item.dni}`];
    const registration = registrations.get(item.dni);
    return {
      kind: 'IND' as const,
      eventId: item.eventId,
      dni: item.dni,
      status: item.status,
      timeMs: item.timeMs ?? null,
      categorySnapshot: item.categorySnapshot,
      positionInCategory: rank?.positionInCategory ?? null,
      overallPosition: rank?.overallPosition ?? null,
      swimmerName: registration ? `${registration.firstName} ${registration.lastName}` : item.dni,
      eventName: eventName(item.eventId),
    };
  });

  const team = teamItems.map((item) => {
    const rank = teamRanks[`${item.eventId}|${item.teamId}`];
    const stored = teams.get(item.teamId);
    return {
      kind: 'TEAM' as const,
      eventId: item.eventId,
      teamId: item.teamId,
      status: item.status,
      legs: (item.legs ?? []) as Leg[],
      extraMeters: item.extraMeters ?? 0,
      distanceMeters: item.distanceMeters ?? 0,
      timeMs: item.timeMs ?? null,
      closed: isTeamResultClosed(item),
      categorySnapshot: item.categorySnapshot,
      manualPosition: (item.manualPosition as number | null | undefined) ?? null,
      timedBy: (item.timedBy as TimekeeperInfo | null | undefined) ?? null,
      timekeepers: (item.timekeepers as TimekeeperInfo[] | undefined) ?? [],
      positionInCategory: (item.manualPosition as number | null | undefined) ?? rank?.positionInCategory ?? null,
      overallPosition: rank?.overallPosition ?? null,
      teamName: stored?.name ?? item.teamName ?? 'Equipo',
      eventName: eventName(item.eventId),
      members: stored?.members ?? [],
    };
  });

  return { individual, team };
}

interface RankRow {
  id: string;
  eventId: string;
  categoryKey: string;
  status: 'OK' | 'DNS' | 'DSQ';
  rank: number[];
}

/** Rankea cada prueba por separado (los tiempos de distintas pruebas no se mezclan). */
function rankByEvent(rows: RankRow[]): Record<string, { positionInCategory: number | null; overallPosition: number | null }> {
  const byEvent = new Map<string, RankRow[]>();
  for (const row of rows) {
    const list = byEvent.get(row.eventId) ?? [];
    list.push(row);
    byEvent.set(row.eventId, list);
  }
  const output: Record<string, { positionInCategory: number | null; overallPosition: number | null }> = {};
  for (const list of byEvent.values()) {
    Object.assign(output, rankResults(list));
  }
  return output;
}

export interface IndividualResultInput {
  eventId: string;
  dni: string;
  status: 'OK' | 'DNS' | 'DSQ';
  timeMs: number | null;
}

export async function saveIndividualResults(
  competition: Competition,
  inputs: IndividualResultInput[],
): Promise<void> {
  const registrations = new Map((await loadRegistrations(competition.id)).map((r) => [r.dni, r]));
  const now = new Date().toISOString();

  for (const input of inputs) {
    const registration = registrations.get(input.dni);
    if (!registration) throw unprocessable(`El DNI ${input.dni} no está inscripto`);
    const isIndividualEvent =
      competition.type === 'INDIVIDUAL_Y_POSTAS' &&
      competition.events.some((e) => e.id === input.eventId && e.kind === 'INDIVIDUAL');
    if (!isIndividualEvent) {
      throw unprocessable(`La prueba ${input.eventId} no es una prueba individual de esta competencia`);
    }
    if (input.status === 'OK' && input.timeMs === null) {
      throw unprocessable(`Falta el tiempo de ${registration.firstName} ${registration.lastName}`);
    }

    const k = keys.individualResult(competition.id, input.eventId, input.dni);
    const name = `${registration.firstName} ${registration.lastName}`;
    await putItem({
      ...k,
      entityType: 'RESULT_IND',
      eventId: input.eventId,
      dni: input.dni,
      status: input.status,
      timeMs: input.status === 'OK' ? input.timeMs : null,
      categorySnapshot: {
        ageCategoryId: registration.individualCategoryId,
        ageCategoryName: registration.individualCategoryName,
        genderCategory: individualGenderKey(registration.gender, competition.individualSplitByGender),
      },
      swimmerName: name,
      competitionName: competition.name,
      competitionDate: competition.date,
      GSI1PK: `SWIMMER#${input.dni}`,
      GSI1SK: `RES#${competition.date}#${competition.id}#${input.eventId}`,
      updatedAt: now,
    });
  }
}

export interface LegsSaveInput {
  team: Team;
  payload: LegsPayload;
}

/**
 * Guarda la planilla de pasadas de una posta.
 * Los integrantes deben pertenecer al equipo; la rotación la define el orden de salida.
 */
export async function saveTeamLegs(
  competition: Competition,
  team: Team,
  payload: LegsPayload,
  by: TimekeeperInfo,
): Promise<TeamResult> {
  const posta = resolvePostaEvent(competition, team.eventId);
  const orderedDnis = [...team.members].sort((a, b) => a.order - b.order).map((m) => m.dni);
  const memberDnis = new Set(orderedDnis);

  const legs: Leg[] = [...payload.legs]
    .sort((a, b) => a.legNumber - b.legNumber)
    .map((leg) => {
      if (!memberDnis.has(leg.swimmerDni)) {
        throw unprocessable(`El DNI ${leg.swimmerDni} no pertenece a este equipo`);
      }
      return {
        legNumber: leg.legNumber,
        roundNumber: roundForLeg(leg.legNumber, orderedDnis.length),
        swimmerDni: leg.swimmerDni,
        distanceMeters: leg.distanceMeters,
        timeMs: leg.timeMs,
      };
    });

  const numbers = new Set(legs.map((l) => l.legNumber));
  if (numbers.size !== legs.length) throw unprocessable('Hay pasadas duplicadas en la planilla');

  const distanceMeters = totalDistance(legs, payload.extraMeters);
  const finishTimeMs = payload.finishTimeMs ?? (legs.length > 0 ? legs.reduce((acc, l) => acc + l.timeMs, 0) : null);
  const k = keys.teamResult(competition.id, team.eventId, team.id);
  const existing = await getItem(k.PK, k.SK);
  const now = new Date().toISOString();
  const result: TeamResult & Record<string, unknown> = {
    ...k,
    entityType: 'RESULT_TEAM',
    kind: 'TEAM',
    eventId: team.eventId,
    teamId: team.id,
    status: payload.status,
    legs,
    extraMeters: payload.extraMeters,
    distanceMeters,
    timeMs: finishTimeMs,
    // El cronometrista manda el tiempo final solo al cerrar la posta.
    closed: payload.finishTimeMs != null,
    categorySnapshot: {
      ageCategoryId: team.ageCategoryId,
      ageCategoryName: team.ageCategoryName,
      genderCategory: team.genderCategory,
    },
    manualPosition: (existing?.manualPosition as number | null | undefined) ?? null,
    timedBy: by,
    timekeepers: mergeTimekeepers(existing?.timekeepers as TimekeeperInfo[] | undefined, by),
    positionInCategory: null,
    overallPosition: null,
    teamName: team.name,
    members: team.members.map(memberSummary),
    competitionName: competition.name,
    competitionDate: competition.date,
    competitionExternal: Boolean(competition.external),
    postaDistanceMeters: posta.legMeters,
    GSI1PK: 'TEAM_RESULTS',
    GSI1SK: `RES#${competition.date}#${competition.id}#${team.eventId}#${team.id}`,
    updatedAt: now,
  };
  await putItem(result as unknown as Item);
  return result;
}

/** Guarda o limpia el puesto oficial cargado manualmente para un equipo. */
export async function saveTeamPosition(
  competition: Competition,
  team: Team,
  position: number | null,
): Promise<void> {
  const k = keys.teamResult(competition.id, team.eventId, team.id);
  const existing = await getItem(k.PK, k.SK);
  const now = new Date().toISOString();
  if (existing) {
    await updateFields(k.PK, k.SK, { manualPosition: position, updatedAt: now });
    return;
  }
  const posta = resolvePostaEvent(competition, team.eventId);
  const item: TeamResult & Record<string, unknown> = {
    ...k,
    entityType: 'RESULT_TEAM',
    kind: 'TEAM',
    eventId: team.eventId,
    teamId: team.id,
    status: 'OK',
    legs: [],
    extraMeters: 0,
    distanceMeters: 0,
    timeMs: null,
    categorySnapshot: {
      ageCategoryId: team.ageCategoryId,
      ageCategoryName: team.ageCategoryName,
      genderCategory: team.genderCategory,
    },
    manualPosition: position,
    positionInCategory: null,
    overallPosition: null,
    teamName: team.name,
    members: team.members.map(memberSummary),
    competitionName: competition.name,
    competitionDate: competition.date,
    postaDistanceMeters: posta.legMeters,
    GSI1PK: 'TEAM_RESULTS',
    GSI1SK: `RES#${competition.date}#${competition.id}#${team.eventId}#${team.id}`,
    updatedAt: now,
  };
  await putItem(item as unknown as Item);
}

export async function deleteTeamWithResult(competition: Competition, team: Team): Promise<void> {
  const teamKey = keys.team(competition.id, team.id);
  await deleteItem(teamKey.PK, teamKey.SK);
  const resultKey = keys.teamResult(competition.id, team.eventId, team.id);
  await deleteItem(resultKey.PK, resultKey.SK);
  // Si estaba programado en una serie, deja libre ese lugar.
  await removeTeamFromHeats(competition.id, team.id);
}

export async function deleteCompetitionCascade(competitionId: string): Promise<number> {
  const items = await queryPartition(keys.competitionPrefix(competitionId));
  await deleteKeys(items.map((item) => ({ PK: item.PK, SK: item.SK })));
  return items.length;
}

/* -------------------------------------------------------------------------- */
/*                                Utilidades                                  */
/* -------------------------------------------------------------------------- */

export function findEvent(competition: Competition, eventId: string): CompetitionEvent | undefined {
  return competition.events.find((e) => e.id === eventId);
}

export function genderLabel(gender: Gender): string {
  return gender === 'F' ? 'Femenino' : 'Masculino';
}

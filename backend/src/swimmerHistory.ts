import {
  POSTA_AMERICANA_EVENT_ID,
  buildSwimmerStats,
  legTimeSummary,
  type AgeCalculationMode,
  type SwimmerStats,
  type Competition,
  type MeHistoryRow,
  type MeLeg,
  type MeLegSummary,
  type MeTeamRow,
} from '@competencias/shared';
import { getItem, queryGsi1 } from './db.js';
import { gsi, keys, prefixes } from './keys.js';

/**
 * Historial completo de un nadador por DNI: inscripciones, resultados individuales, pasadas en posta
 * y equipos. Lo usan el detalle de nadador del organizador y el panel del competidor.
 */

export interface SwimmerHistoryRegistration {
  competitionId: string;
  competitionName: string;
  competitionDate: string;
  individualCategoryName: string | null;
  selectedEventIds: string[];
  /** false si la competencia ya no existe. */
  competitionExists: boolean;
}

export interface SwimmerHistory {
  profile: Record<string, any> | null;
  registrations: SwimmerHistoryRegistration[];
  history: MeHistoryRow[];
  /** Mejor tiempo (ms) por id de prueba. */
  personalBests: Record<string, number>;
  legs: MeLeg[];
  legSummaries: MeLegSummary[];
  teams: MeTeamRow[];
  /** Competencias consultadas (para reutilizar sin volver a leerlas). */
  competitions: Map<string, Competition | null>;
}

const idFromPk = (pk: unknown): string => String(pk).replace('COMP#', '');

function eventNameOf(competition: Competition | null | undefined, eventId: string): string {
  if (eventId === POSTA_AMERICANA_EVENT_ID) return 'Posta americana';
  return competition?.events.find((e) => e.id === eventId)?.name ?? eventId;
}

export async function loadSwimmerHistory(dni: string): Promise<SwimmerHistory | null> {
  const profileKey = keys.swimmerProfile(dni);
  const profile = await getItem(profileKey.PK, profileKey.SK);
  const partition = gsi.swimmerPartition(dni);

  const [registrationItems, individualItems, teamResultItems] = await Promise.all([
    queryGsi1(partition, prefixes.gsiRegistration),
    queryGsi1(partition, prefixes.gsiResult),
    queryGsi1(gsi.teamResults, prefixes.result),
  ]);
  if (!profile && registrationItems.length === 0 && individualItems.length === 0) return null;

  const teamItems = teamResultItems.filter((team) =>
    ((team.members ?? []) as { dni: string }[]).some((m) => m.dni === dni),
  );

  // Las competencias se leen una sola vez cada una.
  const competitionIds = new Set<string>([
    ...registrationItems.map((i) => idFromPk(i.PK)),
    ...individualItems.map((i) => idFromPk(i.PK)),
    ...teamItems.map((i) => idFromPk(i.PK)),
  ]);
  const competitions = new Map<string, Competition | null>();
  await Promise.all(
    [...competitionIds].map(async (id) => {
      const k = keys.competition(id);
      const item = await getItem(k.PK, k.SK);
      competitions.set(id, item ? (item as unknown as Competition) : null);
    }),
  );

  const history: MeHistoryRow[] = individualItems
    .map((item) => {
      const competitionId = idFromPk(item.PK);
      return {
        competitionId,
        competitionName: item.competitionName as string,
        competitionDate: item.competitionDate as string,
        eventId: item.eventId as string,
        eventName: eventNameOf(competitions.get(competitionId), item.eventId as string),
        status: item.status as string,
        timeMs: (item.timeMs as number | null) ?? null,
        ageCategoryName: (item.categorySnapshot?.ageCategoryName as string | null) ?? null,
      };
    })
    .sort((a, b) => a.competitionDate.localeCompare(b.competitionDate));

  const personalBests: Record<string, number> = {};
  for (const row of history) {
    if (row.status !== 'OK' || row.timeMs === null) continue;
    const current = personalBests[row.eventId];
    if (current === undefined || row.timeMs < current) personalBests[row.eventId] = row.timeMs;
  }

  const legs: MeLeg[] = [];
  const teams: MeTeamRow[] = [];
  for (const team of teamItems) {
    const mine = ((team.legs ?? []) as { swimmerDni: string; legNumber: number; roundNumber: number; distanceMeters: number; timeMs: number }[])
      .filter((leg) => leg.swimmerDni === dni)
      .sort((a, b) => a.legNumber - b.legNumber);
    for (const leg of mine) {
      legs.push({
        competitionId: idFromPk(team.PK),
        competitionName: team.competitionName,
        competitionDate: team.competitionDate,
        teamName: team.teamName,
        legNumber: leg.legNumber,
        roundNumber: leg.roundNumber,
        distanceMeters: leg.distanceMeters,
        timeMs: leg.timeMs,
      });
    }
    teams.push({
      competitionId: idFromPk(team.PK),
      competitionName: team.competitionName as string,
      competitionDate: team.competitionDate as string,
      teamName: team.teamName as string,
      status: (team.status as string) ?? 'OK',
      distanceMeters: (team.distanceMeters as number) ?? 0,
      timeMs: (team.timeMs as number | null) ?? null,
      manualPosition: (team.manualPosition as number | null | undefined) ?? null,
      ageCategoryName: (team.categorySnapshot?.ageCategoryName as string | null) ?? null,
      genderCategory: (team.categorySnapshot?.genderCategory as string) ?? 'UNICA',
      teammates: ((team.members ?? []) as { dni: string; firstName: string; lastName: string }[])
        .filter((m) => m.dni !== dni)
        .map((m) => `${m.firstName} ${m.lastName}`),
      myLegs: mine.map((l) => ({ legNumber: l.legNumber, distanceMeters: l.distanceMeters, timeMs: l.timeMs })),
    });
  }
  legs.sort((a, b) => a.competitionDate.localeCompare(b.competitionDate) || a.legNumber - b.legNumber);
  teams.sort((a, b) => b.competitionDate.localeCompare(a.competitionDate));

  const byDistance: Record<string, number[]> = {};
  for (const leg of legs) {
    const key = `${leg.distanceMeters}m`;
    (byDistance[key] ??= []).push(leg.timeMs);
  }
  const legSummaries: MeLegSummary[] = Object.entries(byDistance).map(([distance, timesMs]) => ({
    distance,
    passes: timesMs.length,
    ...(legTimeSummary(timesMs) ?? { best: null, worst: null, average: null }),
  }));

  const registrations: SwimmerHistoryRegistration[] = registrationItems.map((item) => {
    const competitionId = idFromPk(item.PK);
    const competition = competitions.get(competitionId) ?? null;
    return {
      competitionId,
      competitionName: competition?.name ?? 'Competencia eliminada',
      competitionDate: (item.GSI1SK as string).split('#')[1] ?? '',
      individualCategoryName: (item.individualCategoryName as string | null) ?? null,
      selectedEventIds: (item.selectedEventIds as string[]) ?? [],
      competitionExists: competition !== null,
    };
  });

  return { profile, registrations, history, personalBests, legs, legSummaries, teams, competitions };
}

/** Estadísticas del nadador (mejores tiempos, evolución, edad, postas) a partir de su historial. */
export function buildStatsFromHistory(history: SwimmerHistory, today: string): SwimmerStats {
  const ageModes: Record<string, AgeCalculationMode> = {};
  for (const [id, competition] of history.competitions) {
    if (competition) ageModes[id] = competition.ageCalculationMode;
  }
  const profile = history.profile;
  return buildSwimmerStats({
    birthDate: (profile?.birthDate as string | undefined) || null,
    time50mFreeMs: (profile?.time50mFreeMs as number | null | undefined) ?? null,
    today,
    ageModes,
    registrations: history.registrations
      .filter((r) => r.competitionExists)
      .map((r) => ({ competitionId: r.competitionId, competitionDate: r.competitionDate })),
    legs: history.legs.map((l) => ({
      competitionId: l.competitionId,
      competitionName: l.competitionName,
      competitionDate: l.competitionDate,
      teamName: l.teamName,
      legNumber: l.legNumber,
      distanceMeters: l.distanceMeters,
      timeMs: l.timeMs,
    })),
    individual: history.history.map((h) => ({
      competitionId: h.competitionId,
      competitionName: h.competitionName,
      competitionDate: h.competitionDate,
      eventId: h.eventId,
      eventName: h.eventName,
      status: h.status,
      timeMs: h.timeMs,
    })),
    teams: history.teams.map((t) => ({
      competitionId: t.competitionId,
      competitionName: t.competitionName,
      competitionDate: t.competitionDate,
      status: t.status,
      distanceMeters: t.distanceMeters,
      manualPosition: t.manualPosition,
      ageCategoryName: t.ageCategoryName,
      teammates: t.teammates,
    })),
  });
}

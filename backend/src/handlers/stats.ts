import {
  POSTA_AMERICANA_EVENT_ID,
  dniSchema,
  legTimeSummary,
  type Competition,
} from '@competencias/shared';
import { type Ctx } from './context.js';
import { buildResultsView, loadCompetition, loadRegistrations, stripKeys } from '../domain.js';
import { getItem, queryGsi1 } from '../db.js';
import { gsi, keys, prefixes } from '../keys.js';
import { notFound, ok } from '../http.js';

/** Podios, distribución por categoría y comparación 50m libre vs. tiempo real de una competencia. */
export async function competitionStats({ params }: Ctx) {
  const competition = await loadCompetition(params.id);
  const registrations = await loadRegistrations(competition.id);
  const results = await buildResultsView(competition);

  const registrationsByCategory: Record<string, number> = {};
  for (const registration of registrations) {
    const key = registration.individualCategoryName ?? 'Sin categoría';
    registrationsByCategory[key] = (registrationsByCategory[key] ?? 0) + 1;
  }

  const byDni = new Map(registrations.map((r) => [r.dni, r]));
  const comparisons = results.individual
    .filter((r) => r.timeMs !== null && r.status === 'OK' && isFiftyMeters(competition, r.eventId))
    .map((r) => {
      const registration = byDni.get(r.dni);
      const estimated = registration?.time50mFreeMs ?? null;
      return {
        swimmerName: r.swimmerName,
        eventName: r.eventName,
        estimatedMs: estimated,
        realMs: r.timeMs,
        diffMs: estimated !== null && r.timeMs !== null ? r.timeMs - estimated : null,
      };
    });

  return ok({
    results,
    registrationsTotal: registrations.length,
    registrationsByCategory,
    comparisons,
  });
}

function isFiftyMeters(competition: Competition, eventId: string): boolean {
  if (competition.type === 'POSTA_AMERICANA') return false;
  return competition.events.some((e) => e.id === eventId && e.kind === 'INDIVIDUAL' && e.distanceMeters === 50);
}

/** Listado de nadadores conocidos (por DNI). */
export async function swimmersList() {
  const items = await queryGsi1(gsi.swimmers);
  return ok({
    swimmers: items.map((item) => {
      const profile = stripKeys<Record<string, any>>(item);
      return {
        dni: profile.dni,
        firstName: profile.firstName,
        lastName: profile.lastName,
        gender: profile.gender,
        time50mFreeMs: profile.time50mFreeMs ?? null,
      };
    }),
  });
}

/** Historial completo de un nadador: competencias, mejores marcas y pasadas en posta. */
export async function swimmerDetail({ params }: Ctx) {
  const dni = dniSchema.parse(params.dni);
  const profileKey = keys.swimmerProfile(dni);
  const profile = await getItem(profileKey.PK, profileKey.SK);
  const partition = gsi.swimmerPartition(dni);

  const registrationItems = await queryGsi1(partition, prefixes.gsiRegistration);
  const individualItems = await queryGsi1(partition, prefixes.gsiResult);
  if (!profile && registrationItems.length === 0 && individualItems.length === 0) {
    throw notFound('No hay historial para ese DNI');
  }

  const history = individualItems
    .map((item) => ({
      competitionName: item.competitionName as string,
      competitionDate: item.competitionDate as string,
      eventId: item.eventId as string,
      eventName: item.eventId === POSTA_AMERICANA_EVENT_ID ? 'Posta americana' : (item.eventId as string),
      status: item.status as string,
      timeMs: (item.timeMs as number | null) ?? null,
      ageCategoryName: (item.categorySnapshot?.ageCategoryName as string | null) ?? null,
    }))
    .sort((a, b) => a.competitionDate.localeCompare(b.competitionDate));

  const personalBests: Record<string, number> = {};
  for (const row of history) {
    if (row.status !== 'OK' || row.timeMs === null) continue;
    const current = personalBests[row.eventId];
    if (current === undefined || row.timeMs < current) personalBests[row.eventId] = row.timeMs;
  }

  // Pasadas en posta: se buscan en los resultados de posta donde participó el nadador.
  const teamResults = await queryGsi1(gsi.teamResults, prefixes.result);
  const legs: {
    competitionName: string;
    competitionDate: string;
    teamName: string;
    legNumber: number;
    roundNumber: number;
    distanceMeters: number;
    timeMs: number;
  }[] = [];
  for (const team of teamResults) {
    const participated = (team.members ?? []).some((m: { dni: string }) => m.dni === dni);
    if (!participated) continue;
    for (const leg of team.legs ?? []) {
      if (leg.swimmerDni !== dni) continue;
      legs.push({
        competitionName: team.competitionName,
        competitionDate: team.competitionDate,
        teamName: team.teamName,
        legNumber: leg.legNumber,
        roundNumber: leg.roundNumber,
        distanceMeters: leg.distanceMeters,
        timeMs: leg.timeMs,
      });
    }
  }
  legs.sort((a, b) => a.competitionDate.localeCompare(b.competitionDate) || a.legNumber - b.legNumber);

  const byDistance: Record<string, { timesMs: number[]; passes: number }> = {};
  for (const leg of legs) {
    const key = `${leg.distanceMeters}m`;
    byDistance[key] = byDistance[key] ?? { timesMs: [], passes: 0 };
    byDistance[key].timesMs.push(leg.timeMs);
    byDistance[key].passes += 1;
  }
  const legSummaries = Object.entries(byDistance).map(([distance, data]) => ({
    distance,
    passes: data.passes,
    ...(legTimeSummary(data.timesMs) ?? { best: null, worst: null, average: null }),
  }));

  return ok({
    profile: profile
      ? {
          dni,
          firstName: profile.firstName,
          lastName: profile.lastName,
          gender: profile.gender,
          birthDate: profile.birthDate,
          time50mFreeMs: profile.time50mFreeMs ?? null,
        }
      : null,
    registrations: await Promise.all(
      registrationItems.map(async (item) => {
        const competitionId = (item.PK as string).replace('COMP#', '');
        const competitionItem = await getItem(keys.competition(competitionId).PK, 'METADATA');
        return {
          competitionId,
          competitionName: (competitionItem?.name as string) ?? 'Competencia eliminada',
          competitionDate: (item.GSI1SK as string).split('#')[1] ?? '',
          individualCategoryName: (item.individualCategoryName as string | null) ?? null,
          selectedEventIds: (item.selectedEventIds as string[]) ?? [],
        };
      }),
    ),
    history,
    personalBests,
    legs,
    legSummaries,
  });
}

/** Ranking histórico de equipos con promedios por categoría de posta y rama. */
export async function teamsStats() {
  const items = await queryGsi1(gsi.teamResults, prefixes.result);
  const rows = items.map((item) => ({
    competitionName: item.competitionName as string,
    competitionDate: item.competitionDate as string,
    teamName: item.teamName as string,
    eventId: item.eventId as string,
    status: item.status as string,
    distanceMeters: (item.distanceMeters as number) ?? 0,
    timeMs: (item.timeMs as number | null) ?? null,
    ageCategoryName: (item.categorySnapshot?.ageCategoryName as string | null) ?? 'Sin categoría',
    genderCategory: (item.categorySnapshot?.genderCategory as string) ?? 'UNICA',
    manualPosition: (item.manualPosition as number | null | undefined) ?? null,
    timekeepers: ((item.timekeepers as { firstName: string; lastName: string }[] | undefined) ?? []).map((t) =>
      `${t.firstName} ${t.lastName}`.trim(),
    ),
    members: ((item.members as { firstName: string; lastName: string; age: number }[]) ?? []).map(
      (m) => `${m.firstName} ${m.lastName} (${m.age})`,
    ),
  }));

  const podiums = {
    first: rows.filter((r) => r.manualPosition === 1).length,
    second: rows.filter((r) => r.manualPosition === 2).length,
    third: rows.filter((r) => r.manualPosition === 3).length,
    total: rows.filter((r) => r.manualPosition !== null && r.manualPosition <= 3).length,
  };

  const groups = new Map<string, { key: string; count: number; distanceSum: number; timeSum: number; timeCount: number }>();
  for (const row of rows) {
    const key = `${row.ageCategoryName} · ${row.genderCategory}`;
    const group = groups.get(key) ?? { key, count: 0, distanceSum: 0, timeSum: 0, timeCount: 0 };
    group.count += 1;
    group.distanceSum += row.distanceMeters;
    if (row.timeMs !== null) {
      group.timeSum += row.timeMs;
      group.timeCount += 1;
    }
    groups.set(key, group);
  }

  return ok({
    teams: rows.sort((a, b) => b.competitionDate.localeCompare(a.competitionDate)),
    podiums,
    groups: [...groups.values()].map((g) => ({
      key: g.key,
      count: g.count,
      averageDistanceMeters: Math.round(g.distanceSum / g.count),
      averageTimeMs: g.timeCount ? Math.round(g.timeSum / g.timeCount) : null,
    })),
  });
}
import {
  dniSchema,
  todayART,
  type Competition,
} from '@competencias/shared';
import { type Ctx } from './context.js';
import { buildResultsView, loadCompetition, loadRegistrations, stripKeys } from '../domain.js';
import { queryGsi1 } from '../db.js';
import { buildStatsFromHistory, loadSwimmerHistory } from '../swimmerHistory.js';
import { loadRankingRows } from '../swimmerRanking.js';
import { loadCompetitionLegs, parseDistanceQuery } from '../competitionLegs.js';
import { gsi, prefixes } from '../keys.js';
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

/** Pasadas, promedio y ranking de una competencia (vista del organizador). */
export async function competitionLegs({ params, query }: Ctx) {
  const competition = await loadCompetition(params.id);
  return ok(await loadCompetitionLegs(competition, parseDistanceQuery(query.distancia), null));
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
  const history = await loadSwimmerHistory(dni);
  if (!history) throw notFound('No hay historial para ese DNI');
  const profile = history.profile;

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
    registrations: history.registrations.map(({ competitionExists: _exists, ...rest }) => rest),
    history: history.history,
    personalBests: history.personalBests,
    legs: history.legs,
    legSummaries: history.legSummaries,
    stats: buildStatsFromHistory(history, todayART()),
  });
}

/**
 * Padrón con mejor y promedio de 50 m en pasadas de posta, edad actual y cantidad de pasadas.
 * El cliente ubica a cada nadador con `rankSwimmer` (shared) sobre estas mismas filas.
 */
export async function swimmersRanking() {
  const { swimmers, rows } = await loadRankingRows(todayART());
  const byDni = new Map(rows.map((r) => [r.dni, r]));
  return ok({
    swimmers: swimmers.map((s) => ({
      ...(byDni.get(s.dni) as NonNullable<ReturnType<typeof byDni.get>>),
      firstName: s.firstName,
      lastName: s.lastName,
      birthDate: s.birthDate,
    })),
  });
}

/**
 * Ranking histórico de equipos con promedios por categoría de posta y rama.
 * Las competencias externas (piletas de terceros) cuentan por defecto; `?externas=0` las excluye.
 */
export async function teamsStats({ query }: Ctx) {
  const includeExternal = query.externas !== '0';
  const items = (await queryGsi1(gsi.teamResults, prefixes.result)).filter(
    (item) => includeExternal || !item.competitionExternal,
  );
  const rows = items.map((item) => ({
    external: Boolean(item.competitionExternal),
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
import {
  POSTA_AMERICANA_EVENT_ID,
  bestTimesByEvent,
  birthDateMatches,
  categoryKey,
  countParticipations,
  findHeatOfTeam,
  lastTwelveMonthsRange,
  linkAccountSchema,
  meProfileUpdateSchema,
  parseSwimTime,
  pickTodayCompetitions,
  rankSwimmer,
  sortUpcoming,
  swimmerProfileInputSchema,
  todayART,
  mediaKindOf,
  type Competition,
  type MeDashboard,
  type MeGalleryNews,
  type MeGalleryNewsItem,
  type MeLive,
  type MeLiveCompetition,
  type MeProfile,
  type MeStatus,
  type MeUpcomingCompetition,
} from '@competencias/shared';
import { type Ctx } from './context.js';
import { getItem, incrementField, putItem, putItemIf, queryGsi1, updateFieldsIf } from '../db.js';
import { gsi, keys } from '../keys.js';
import { loadCompetition, loadTeams, stripKeys } from '../domain.js';
import { ApiError, conflict, forbidden, notFound, ok, tooManyRequests, unauthorized } from '../http.js';
import { isOrganizer } from '../groups.js';
import { saveSwimmerProfile } from '../swimmerProfile.js';
import { buildStatsFromHistory, loadSwimmerHistory } from '../swimmerHistory.js';
import { loadRankingRows } from '../swimmerRanking.js';
import { readSwimmer, updateSwimmerProfile, type SwimmerView } from './swimmers.js';
import { loadLiveBoardPayload } from './schedule.js';
import { loadCompetitionLegs, parseDistanceQuery } from '../competitionLegs.js';
import { isRegistrationOpen } from './public.js';
import { issueTicket } from '../realtime.js';
import { ensureMediaThumbnail, listReadyMedia } from './media.js';
import { presignThumb, presignView } from '../mediaStore.js';

/** Las cuentas de organizador no se vinculan a un DNI de competidor. */
export function assertCompetitorLinkAllowed(claims: Record<string, unknown> | undefined): void {
  if (isOrganizer(claims)) {
    throw forbidden(
      'Esta cuenta es de organizador y no se puede vincular a un DNI. Para competir, creá o usá otra cuenta (mail o Google).',
    );
  }
}

/** Panel del competidor: cuenta de Cognito vinculada a un DNI del padrón de nadadores. */

/** Intentos fallidos de vinculación por cuenta antes de bloquear un rato (adivinar fechas de nacimiento). */
export const MAX_FAILED_LINKS = 5;
export const LINK_WINDOW_MS = 15 * 60 * 1000;

interface Account {
  dni: string;
  email: string | null;
}

function subOf(ctx: Ctx): string {
  const sub = ctx.claims?.sub;
  if (!sub) throw unauthorized('Iniciá sesión');
  return sub;
}

async function loadAccount(sub: string): Promise<Account | null> {
  const k = keys.account(sub);
  const item = await getItem(k.PK, k.SK);
  return item ? { dni: item.dni as string, email: (item.email as string | null) ?? null } : null;
}

async function requireAccount(ctx: Ctx): Promise<{ sub: string; account: Account }> {
  const sub = subOf(ctx);
  const account = await loadAccount(sub);
  if (!account) throw conflict('Tu cuenta todavía no está vinculada a un DNI');
  return { sub, account };
}

function toProfile(view: SwimmerView): MeProfile {
  return {
    dni: view.dni,
    firstName: view.firstName,
    lastName: view.lastName,
    gender: view.gender,
    birthDate: view.birthDate,
    whatsapp: view.whatsapp,
    trainingSchedule: view.trainingSchedule,
    time50mFreeMs: view.time50mFreeMs,
  };
}

/* ------------------------------ Estado y perfil ------------------------------ */

export async function getMe(ctx: Ctx) {
  const sub = subOf(ctx);
  const account = await loadAccount(sub);
  const status: MeStatus = {
    linked: Boolean(account),
    email: (ctx.claims?.email as string | undefined) ?? account?.email ?? null,
    profile: account ? toProfile(await readSwimmer(account.dni)) : null,
  };
  return ok(status);
}

async function failedLinks(sub: string, now: number): Promise<number> {
  const k = keys.linkAttempts(sub);
  const item = await getItem(k.PK, k.SK);
  if (!item || (item.windowEndsAt as number) <= now) return 0;
  return (item.count as number) ?? 0;
}

async function registerFailedLink(sub: string, now: number): Promise<void> {
  const k = keys.linkAttempts(sub);
  const item = await getItem(k.PK, k.SK);
  if (item && (item.windowEndsAt as number) > now) {
    await incrementField(k.PK, k.SK, 'count', 1);
    return;
  }
  const windowEndsAt = now + LINK_WINDOW_MS;
  await putItem({
    ...k,
    entityType: 'LINK_ATTEMPTS',
    count: 1,
    windowEndsAt,
    ttl: Math.ceil(windowEndsAt / 1000) + 3600,
  });
}

/** Fecha de nacimiento conocida de un DNI: la del perfil o, si no hay perfil, la de alguna inscripción. */
async function knownBirthDate(dni: string): Promise<string | null> {
  const k = keys.swimmerProfile(dni);
  const profile = await getItem(k.PK, k.SK);
  if (profile?.birthDate) return profile.birthDate as string;
  const registrations = await queryGsi1(gsi.swimmerPartition(dni), 'REG#');
  const withBirth = registrations.find((r) => r.birthDate);
  return (withBirth?.birthDate as string | undefined) ?? null;
}

/**
 * Vincula la cuenta con un DNI.
 * - DNI conocido: hay que acertar la fecha de nacimiento del perfil.
 * - DNI nuevo: se crea el perfil con los datos enviados.
 * Una cuenta por DNI y un DNI por cuenta.
 */
export async function linkAccount(ctx: Ctx) {
  assertCompetitorLinkAllowed(ctx.claims);
  const sub = subOf(ctx);
  if (await loadAccount(sub)) throw conflict('Tu cuenta ya está vinculada a un DNI');

  const input = linkAccountSchema.parse(ctx.body);
  const now = Date.now();
  if ((await failedLinks(sub, now)) >= MAX_FAILED_LINKS) {
    throw tooManyRequests('Demasiados intentos. Probá de nuevo en unos minutos.');
  }

  const taken = await getItem(keys.swimmerAccount(input.dni).PK, keys.swimmerAccount(input.dni).SK);
  if (taken) throw conflict('Ese DNI ya tiene una cuenta. Si es tuyo, ingresá con esa cuenta o pedí ayuda al organizador.');

  const known = await knownBirthDate(input.dni);
  if (known) {
    if (!birthDateMatches(known, input.birthDate)) {
      await registerFailedLink(sub, now);
      throw forbidden('Los datos no coinciden con los registrados para ese DNI');
    }
  } else {
    // Nadador nuevo: el perfil se crea con lo que cargó en el formulario.
    const profileInput = swimmerProfileInputSchema.parse({
      ...(input.profile ?? {}),
      dni: input.dni,
      birthDate: input.birthDate,
    });
    if (profileInput.birthDate > todayART() || profileInput.birthDate < '1920-01-01') {
      throw forbidden('Revisá la fecha de nacimiento');
    }
    await saveSwimmerProfile({
      dni: profileInput.dni,
      firstName: profileInput.firstName,
      lastName: profileInput.lastName,
      gender: profileInput.gender,
      birthDate: profileInput.birthDate,
      whatsapp: profileInput.whatsapp,
      trainingSchedule: profileInput.trainingSchedule,
      time50mFreeMs: parseSwimTime(profileInput.time50mFreeTime),
    });
  }

  const email = (ctx.claims?.email as string | undefined) ?? null;
  const claimed = await putItemIf(
    { ...keys.swimmerAccount(input.dni), entityType: 'SWIMMER_ACCOUNT', sub, email, linkedAt: new Date().toISOString() },
    'attribute_not_exists(PK)',
  );
  if (!claimed) throw conflict('Ese DNI ya tiene una cuenta');
  await putItem({ ...keys.account(sub), entityType: 'ACCOUNT', dni: input.dni, email, linkedAt: new Date().toISOString() });

  return ok(
    { linked: true, email, profile: toProfile(await readSwimmer(input.dni)) } satisfies MeStatus,
    201,
  );
}

export async function updateMyProfile(ctx: Ctx) {
  const { account } = await requireAccount(ctx);
  const patch = meProfileUpdateSchema.parse(ctx.body);
  // Solo contacto, horario y 50 m libre: nombre, sexo y fecha de nacimiento los corrige el organizador.
  const allowed: Record<string, unknown> = {};
  if (patch.whatsapp !== undefined) allowed.whatsapp = patch.whatsapp;
  if (patch.trainingSchedule !== undefined) allowed.trainingSchedule = patch.trainingSchedule;
  if (patch.time50mFreeTime !== undefined) allowed.time50mFreeTime = patch.time50mFreeTime;
  return ok({ profile: toProfile(await updateSwimmerProfile(account.dni, allowed)) });
}

/* -------------------------------- Dashboard -------------------------------- */

function toUpcoming(competition: Competition, registeredIds: Set<string>): MeUpcomingCompetition {
  return {
    id: competition.id,
    name: competition.name,
    type: competition.type,
    date: competition.date,
    location: competition.location,
    registrationDeadline: competition.registrationDeadline,
    registrationOpen: isRegistrationOpen(competition),
    registered: registeredIds.has(competition.id),
    external: Boolean(competition.external),
  };
}

/** Anota el último ingreso de la cuenta (como mucho una vez por hora). Si falla, no afecta al panel. */
async function touchLastSeen(dni: string): Promise<void> {
  try {
    const k = keys.swimmerAccount(dni);
    const cutoff = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    await updateFieldsIf(
      k.PK,
      k.SK,
      { lastSeenAt: new Date().toISOString() },
      'attribute_exists(PK) AND (attribute_not_exists(#seen) OR #seen < :cutoff)',
      { ':cutoff': cutoff },
      { '#seen': 'lastSeenAt' },
    );
  } catch {
    // Es solo informativo.
  }
}

export async function getDashboard(ctx: Ctx) {
  const { account } = await requireAccount(ctx);
  await touchLastSeen(account.dni);
  const today = todayART();
  const [history, profileView, competitionItems, rankingData] = await Promise.all([
    loadSwimmerHistory(account.dni),
    readSwimmer(account.dni),
    queryGsi1(gsi.competitions),
    loadRankingRows(today),
  ]);
  if (!history) throw notFound('No hay datos para tu DNI');

  const participations = history.registrations
    .filter((r) => r.competitionExists)
    .sort((a, b) => b.competitionDate.localeCompare(a.competitionDate))
    .map(({ competitionExists: _exists, ...rest }) => rest);
  const counts = countParticipations(
    participations.map((p) => ({ competitionId: p.competitionId, date: p.competitionDate })),
    today,
  );
  const range = lastTwelveMonthsRange(today);

  const personalBests = [...bestTimesByEvent(history.history).values()].map((row) => ({
    eventId: row.eventId,
    eventName: row.eventName,
    timeMs: row.timeMs as number,
    competitionName: row.competitionName,
    competitionDate: row.competitionDate,
  }));

  const registeredIds = new Set(participations.map((p) => p.competitionId));
  const upcomingCompetitions = sortUpcoming(
    competitionItems.map((item) => stripKeys<Competition>(item)).filter((c) => c.status !== 'FINISHED'),
    today,
  ).map((c) => toUpcoming(c, registeredIds));

  const body: MeDashboard = {
    serverNow: Date.now(),
    today,
    profile: toProfile(profileView),
    summary: {
      periodFrom: range.from,
      periodTo: range.to,
      participationsLastYear: counts.lastYear,
      participationsTotal: counts.total,
      teamsTotal: history.teams.length,
    },
    participations,
    personalBests,
    history: [...history.history].sort((a, b) => b.competitionDate.localeCompare(a.competitionDate)),
    legs: history.legs,
    legSummaries: history.legSummaries,
    teams: history.teams,
    stats: buildStatsFromHistory(history, today),
    ranking: rankSwimmer(rankingData.rows, account.dni),
    upcoming: upcomingCompetitions,
  };
  return ok(body);
}

/* ---------------------------------- En vivo --------------------------------- */

async function liveForCompetition(competition: Competition, dni: string): Promise<MeLiveCompetition> {
  const base: MeLiveCompetition = {
    competitionId: competition.id,
    name: competition.name,
    date: competition.date,
    type: competition.type,
    tracked: false,
    postaDurationMs: competition.postaDurationMinutes * 60_000,
    team: null,
    heat: null,
    board: null,
  };
  if (competition.type !== 'POSTA_AMERICANA') return base;

  const teams = await loadTeams(competition.id);
  const myTeam = teams.find((t) => t.eventId === POSTA_AMERICANA_EVENT_ID && t.members.some((m) => m.dni === dni));
  if (!myTeam) return base;

  const payload = await loadLiveBoardPayload(competition);
  const row = payload.teams.find((t) => t.teamId === myTeam.id);
  const heat = findHeatOfTeam(payload.heats, myTeam.id);
  const entry = heat?.lanes.find((l) => l.teamId === myTeam.id) ?? null;
  const key = categoryKey(myTeam.ageCategoryId, myTeam.genderCategory);
  const group = payload.ranking.find((g) => g.key === key) ?? null;

  return {
    ...base,
    tracked: true,
    team: {
      id: myTeam.id,
      name: myTeam.name,
      members: [...myTeam.members].sort((a, b) => a.order - b.order).map((m) => `${m.firstName} ${m.lastName}`),
    },
    heat: heat
      ? {
          id: heat.id,
          order: heat.order,
          name: heat.name ?? null,
          startTime: heat.startTime,
          status: heat.status,
          startedAt: heat.startedAt,
          lane: entry?.lane ?? null,
        }
      : null,
    board: row
      ? {
          distanceMeters: row.distanceMeters,
          legsCount: row.legsCount,
          currentSwimmer: row.currentSwimmer,
          lastLeg: row.lastLeg,
          legs: row.legs,
          closed: row.closed,
          position: row.position,
          officialPosition: row.officialPosition,
          categoryLabel: group?.label ?? null,
          ranking: (group?.teams ?? []).map((t) => ({
            teamId: t.teamId,
            name: t.name,
            distanceMeters: t.distanceMeters,
            position: t.position,
            officialPosition: t.officialPosition,
            closed: t.closed,
            mine: t.teamId === myTeam.id,
          })),
          partial: payload.partial,
        }
      : null,
  };
}

/** Competencias de hoy donde el competidor está inscripto, con su equipo, serie, carril y metros. */
export async function getLive(ctx: Ctx) {
  const { account } = await requireAccount(ctx);
  const today = todayART();
  // Solo las inscripciones de hoy (la clave del índice empieza con la fecha): barato para consultar seguido.
  const todayRegistrations = await queryGsi1(gsi.swimmerPartition(account.dni), `REG#${today}#`);
  const todays = pickTodayCompetitions(
    todayRegistrations.map((r) => ({ date: today, competitionId: String(r.PK).replace('COMP#', '') })),
    today,
  );
  const competitions = await Promise.all(
    todays.map(async (entry) => {
      try {
        return await liveForCompetition(await loadCompetition(entry.competitionId), account.dni);
      } catch (error) {
        // La competencia pudo borrarse después de la inscripción.
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    }),
  );
  const body: MeLive = {
    serverNow: Date.now(),
    today,
    competitions: competitions.filter((c): c is MeLiveCompetition => c !== null),
  };
  return ok(body);
}

/** Pasadas, promedio y ranking de una competencia en la que el competidor está inscripto. */
export async function getCompetitionLegs(ctx: Ctx) {
  const { account } = await requireAccount(ctx);
  const competition = await loadCompetition(ctx.params.id);
  const registration = await getItem(
    keys.registration(competition.id, account.dni).PK,
    keys.registration(competition.id, account.dni).SK,
  );
  if (!registration) throw forbidden('No estás inscripto en esa competencia');
  return ok(await loadCompetitionLegs(competition, parseDistanceQuery(ctx.query.distancia), account.dni));
}

/** Fotos y videos subidos después de la última visita a la galería de cada competencia. */
export async function getGalleryNews(ctx: Ctx) {
  const { sub, account } = await requireAccount(ctx);
  const history = await loadSwimmerHistory(account.dni);
  const participations = (history?.registrations ?? []).filter((registration) => registration.competitionExists);
  const unseen: MeGalleryNewsItem[] = [];

  for (const participation of participations) {
    const seen = await getItem(keys.gallerySeen(sub, participation.competitionId).PK, keys.gallerySeen(sub, participation.competitionId).SK);
    const seenAt = (seen?.seenAt as string | undefined) ?? null;
    const media = await listReadyMedia(participation.competitionId);
    for (const item of media) {
      if (seenAt && item.createdAt <= seenAt) continue;
      unseen.push({
        mediaId: item.mediaId,
        competitionId: participation.competitionId,
        competitionName: participation.competitionName,
        kind: mediaKindOf(item.contentType),
        contentType: item.contentType,
        fileName: item.fileName,
        createdAt: item.createdAt,
        thumbUrl: null,
        viewUrl: null,
      });
    }
  }

  unseen.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const items = unseen.slice(0, 4);
  for (const item of items) {
    if (item.kind !== 'image') continue;
    const media = (await listReadyMedia(item.competitionId)).find((entry) => entry.mediaId === item.mediaId);
    if (!media) continue;
    try {
      if (await ensureMediaThumbnail(item.competitionId, media)) item.thumbUrl = await presignThumb(item.competitionId, item.mediaId);
      else item.viewUrl = await presignView(item.competitionId, item.mediaId);
    } catch (error) {
      console.warn(JSON.stringify({ thumb: 'news-failed', mediaId: item.mediaId, message: error instanceof Error ? error.message : 'error' }));
    }
  }

  const body: MeGalleryNews = { unseenCount: unseen.length, items };
  return ok(body);
}

/** Marca la galería como vista. Mirar el resumen no alcanza para ocultar el aviso. */
export async function markGallerySeen(ctx: Ctx) {
  const { sub, account } = await requireAccount(ctx);
  const registration = await getItem(keys.registration(ctx.params.id, account.dni).PK, keys.registration(ctx.params.id, account.dni).SK);
  if (!registration) throw forbidden('No estás inscripto en esa competencia');
  await putItem({
    ...keys.gallerySeen(sub, ctx.params.id),
    entityType: 'GALLERY_SEEN',
    seenAt: new Date().toISOString(),
  });
  return ok({ seen: true });
}

export async function competitorWsTicket(ctx: Ctx) {
  const { sub, account } = await requireAccount(ctx);
  const registration = await getItem(keys.registration(ctx.params.id, account.dni).PK, keys.registration(ctx.params.id, account.dni).SK);
  if (!registration) throw forbidden('No estás inscripto en esa competencia');
  const issued = await issueTicket({ competitionId: ctx.params.id, role: 'competitor', sessionId: sub });
  return ok(issued);
}

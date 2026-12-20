import {
  POSTA_AMERICANA_EVENT_ID,
  assignLane,
  competitionPhase,
  findHeatOfTeam,
  heatLanesSchema,
  heatStartSchema,
  moveTeamSchema,
  scheduleInputSchema,
  validateHeatLanes,
  validateSchedule,
  type Competition,
  type Heat,
} from '@competencias/shared';
import { type Ctx } from './context.js';
import { loadCompetition, loadResultItems, loadTeams, publicCompetition } from '../domain.js';
import { deleteKeys, getItem, updateFields } from '../db.js';
import { keys, prefixes } from '../keys.js';
import { conflict, notFound, ok, unprocessable } from '../http.js';
import {
  createHeatId,
  deleteHeats,
  laneCountOf,
  loadHeat,
  loadHeats,
  markHeatFinished,
  markHeatPending,
  markHeatStarted,
  savePendingHeat,
  updatePendingLanes,
} from '../heats.js';
import { loadActiveLockMap } from '../locks.js';
import { buildLiveBoardData, stripPrivateBoardData, type BoardResult } from '../liveBoard.js';
import { rateLimit } from '../rateLimit.js';
import { issueTicket, publish } from '../realtime.js';

/** Programación y gestión en vivo de series. Solo para postas americanas. */

export function assertPostaAmericana(competition: Competition): void {
  if (competition.type !== 'POSTA_AMERICANA') {
    throw unprocessable('La programación de series solo está disponible en postas americanas');
  }
}

async function loadPostaCompetition(id: string): Promise<Competition> {
  const competition = await loadCompetition(id);
  assertPostaAmericana(competition);
  return competition;
}

function heatLabel(heat: Heat): string {
  return heat.name || (heat.startTime ? `serie de las ${heat.startTime}` : `serie ${heat.order}`);
}

async function schedulePayload(competition: Competition) {
  const teams = await loadTeams(competition.id);
  const heats = await loadHeats(competition.id, new Set(teams.map((t) => t.id)));
  return { laneCount: laneCountOf(competition), heats };
}

/* ------------------------------ Cronograma -------------------------------- */

export async function getSchedule({ params }: Ctx) {
  const competition = await loadPostaCompetition(params.id);
  return ok(await schedulePayload(competition));
}

/** Reemplaza la cantidad de carriles y las series pendientes. Las series largadas no se tocan. */
export async function putSchedule({ params, body }: Ctx) {
  const competition = await loadPostaCompetition(params.id);
  const input = scheduleInputSchema.parse(body);
  const teams = await loadTeams(competition.id);
  const existing = await loadHeats(competition.id);
  const byId = new Map(existing.map((h) => [h.id, h]));
  const locked = existing.filter((h) => h.status !== 'PENDING');
  const lockedIds = new Set(locked.map((h) => h.id));

  for (const heat of input.heats) {
    if (heat.id && lockedIds.has(heat.id)) {
      throw conflict('Una de las series ya largó y no se puede modificar. Recargá la pantalla.');
    }
  }
  const problem = validateSchedule(
    { laneCount: input.laneCount, heats: input.heats },
    new Set(teams.map((t) => t.id)),
    new Set(locked.flatMap((h) => h.lanes.map((l) => l.teamId))),
  );
  if (problem) throw unprocessable(problem);

  const maxLockedOrder = locked.reduce((max, h) => Math.max(max, h.order), 0);
  const next: Heat[] = input.heats.map((heat, index) => ({
    id: heat.id && byId.has(heat.id) ? heat.id : createHeatId(),
    order: maxLockedOrder + index + 1,
    startTime: heat.startTime ?? null,
    name: heat.name || undefined,
    lanes: heat.lanes.map((l) => ({ teamId: l.teamId, lane: l.lane ?? null })),
    status: 'PENDING',
    startedAt: null,
    endedAt: null,
  }));

  for (const heat of next) {
    const saved = await savePendingHeat(competition.id, heat);
    if (!saved) throw conflict('Una serie largó mientras editabas el cronograma. Recargá la pantalla.');
  }
  const keep = new Set(next.map((h) => h.id));
  const removed = existing.filter((h) => h.status === 'PENDING' && !keep.has(h.id)).map((h) => h.id);
  await deleteHeats(competition.id, removed);

  const k = keys.competition(competition.id);
  await updateFields(k.PK, k.SK, { laneCount: input.laneCount, updatedAt: new Date().toISOString() });

  await publish(competition.id, { type: 'heat' });
  const updated = { ...competition, laneCount: input.laneCount };
  return ok(await schedulePayload(updated));
}

/** Cambia carriles de una serie pendiente (el sorteo de último momento). */
export async function setHeatLanes({ params, body }: Ctx) {
  const competition = await loadPostaCompetition(params.id);
  const { lanes } = heatLanesSchema.parse(body);
  const heat = await loadHeat(competition.id, params.heatId);
  if (!heat) throw notFound('La serie no existe');
  if (heat.status !== 'PENDING') throw conflict('La serie ya largó: no se pueden cambiar los carriles');

  const requested = new Map(lanes.map((l) => [l.teamId, l.lane ?? null]));
  for (const teamId of requested.keys()) {
    if (!heat.lanes.some((entry) => entry.teamId === teamId)) {
      throw unprocessable('Un equipo no pertenece a esta serie');
    }
  }
  const merged = heat.lanes.map((entry) =>
    requested.has(entry.teamId) ? { teamId: entry.teamId, lane: requested.get(entry.teamId)! } : entry,
  );
  const problem = validateHeatLanes(merged, laneCountOf(competition));
  if (problem) throw unprocessable(problem);

  const saved = await updatePendingLanes(competition.id, heat.id, merged);
  if (!saved) throw conflict('La serie ya largó: no se pueden cambiar los carriles');
  await publish(competition.id, { type: 'heat', heatId: heat.id });
  return ok({ heat: { ...heat, lanes: merged } });
}

/** Pasa un equipo a otra serie pendiente, o lo saca de la programación. */
export async function moveTeam({ params, body }: Ctx) {
  const competition = await loadPostaCompetition(params.id);
  const { teamId, heatId, lane } = moveTeamSchema.parse(body);
  const laneCount = laneCountOf(competition);
  const teams = await loadTeams(competition.id);
  if (!teams.some((t) => t.id === teamId)) throw notFound('El equipo no existe');

  const heats = await loadHeats(competition.id, new Set(teams.map((t) => t.id)));
  const source = findHeatOfTeam(heats, teamId);
  const target = heatId ? heats.find((h) => h.id === heatId) ?? null : null;
  if (heatId && !target) throw notFound('La serie de destino no existe');
  if (source && source.status !== 'PENDING') throw conflict('El equipo está en una serie que ya largó');
  if (target && target.status !== 'PENDING') throw conflict('La serie de destino ya largó');

  if (source && target && source.id === target.id) {
    const lanes = assignLane(source.lanes, teamId, lane ?? null, laneCount);
    const problem = validateHeatLanes(lanes, laneCount);
    if (problem) throw unprocessable(problem);
    if (!(await updatePendingLanes(competition.id, source.id, lanes))) throw conflict('La serie ya largó');
  } else {
    let targetLanes = target?.lanes ?? [];
    if (target) {
      targetLanes = [...target.lanes, { teamId, lane: lane ?? null }];
      const problem = validateHeatLanes(targetLanes, laneCount);
      if (problem) throw unprocessable(problem);
    }
    if (source) {
      const rest = source.lanes.filter((entry) => entry.teamId !== teamId);
      if (!(await updatePendingLanes(competition.id, source.id, rest))) throw conflict('La serie ya largó');
    }
    if (target && !(await updatePendingLanes(competition.id, target.id, targetLanes))) {
      throw conflict('La serie de destino ya largó');
    }
  }

  await publish(competition.id, { type: 'heat' });
  return ok(await schedulePayload(competition));
}

/* ------------------------------ Largada y fin ----------------------------- */

/** Borra los resultados con pasadas de estos equipos (para que el reloj derivado de la largada no arrastre datos viejos). */
async function clearTeamResults(competitionId: string, teamIds: string[]): Promise<void> {
  const toDelete: { PK: string; SK: string }[] = [];
  for (const teamId of teamIds) {
    const k = keys.teamResult(competitionId, POSTA_AMERICANA_EVENT_ID, teamId);
    const item = await getItem(k.PK, k.SK);
    if (item && ((item.legs as unknown[] | undefined)?.length ?? 0) > 0) toDelete.push(k);
  }
  await deleteKeys(toDelete);
}

async function teamsWithLegs(competitionId: string, teamIds: string[]): Promise<string[]> {
  const found: string[] = [];
  for (const teamId of teamIds) {
    const k = keys.teamResult(competitionId, POSTA_AMERICANA_EVENT_ID, teamId);
    const item = await getItem(k.PK, k.SK);
    if (item && ((item.legs as unknown[] | undefined)?.length ?? 0) > 0) found.push(teamId);
  }
  return found;
}

/**
 * Largada de la serie: guarda la hora del servidor. Desde ese instante los celulares de los equipos
 * de la serie arrancan solos (el reloj se deriva de `startedAt`).
 */
export async function startHeat({ params, body }: Ctx) {
  const competition = await loadPostaCompetition(params.id);
  const options = heatStartSchema.parse(body ?? {});
  const heat = await loadHeat(competition.id, params.heatId);
  if (!heat) throw notFound('La serie no existe');
  if (heat.status !== 'PENDING') throw conflict('La serie ya largó');

  const teams = await loadTeams(competition.id);
  const teamIds = new Set(teams.map((t) => t.id));
  const lanes = heat.lanes.filter((entry) => teamIds.has(entry.teamId));
  if (lanes.length === 0) throw unprocessable('La serie no tiene equipos');

  const running = (await loadHeats(competition.id)).find((h) => h.status === 'RUNNING' && h.id !== heat.id);
  if (running && !options.force) {
    throw conflict(`Ya hay una serie corriendo (${heatLabel(running)}). Finalizala antes de largar otra.`);
  }

  const withLegs = await teamsWithLegs(competition.id, lanes.map((l) => l.teamId));
  if (withLegs.length > 0 && !options.clearResults) {
    throw conflict('Hay equipos de la serie con pasadas ya cargadas. Confirmá para borrarlas y largar.');
  }
  if (withLegs.length > 0) await clearTeamResults(competition.id, withLegs);

  const now = Date.now();
  if (!(await markHeatStarted(competition.id, heat.id, now))) throw conflict('La serie ya largó');

  await Promise.all([
    publish(competition.id, { type: 'heat', heatId: heat.id }),
    publish(competition.id, { type: 'board' }, 'viewers'),
  ]);
  return ok({ heat: { ...heat, status: 'RUNNING', startedAt: now, endedAt: null }, serverNow: now });
}

export async function endHeat({ params }: Ctx) {
  const competition = await loadPostaCompetition(params.id);
  const heat = await loadHeat(competition.id, params.heatId);
  if (!heat) throw notFound('La serie no existe');
  const now = Date.now();
  if (!(await markHeatFinished(competition.id, heat.id, now))) throw conflict('La serie no está corriendo');
  await publish(competition.id, { type: 'heat', heatId: heat.id });
  return ok({ heat: { ...heat, status: 'FINISHED', endedAt: now }, serverNow: now });
}

/** Vuelve la serie a pendiente (largada por error). Borra las pasadas que se hayan cargado. */
export async function resetHeat({ params }: Ctx) {
  const competition = await loadPostaCompetition(params.id);
  const heat = await loadHeat(competition.id, params.heatId);
  if (!heat) throw notFound('La serie no existe');
  if (heat.status === 'PENDING') throw conflict('La serie todavía no largó');
  await clearTeamResults(
    competition.id,
    heat.lanes.map((l) => l.teamId),
  );
  await markHeatPending(competition.id, heat.id);
  await Promise.all([
    publish(competition.id, { type: 'heat', heatId: heat.id }),
    publish(competition.id, { type: 'board' }, 'viewers'),
  ]);
  return ok({ heat: { ...heat, status: 'PENDING', startedAt: null, endedAt: null } });
}

/* ------------------------------- En vivo ---------------------------------- */

/** Todo lo que necesita la pestaña En vivo y el monitor en una sola respuesta. */
export async function getLiveBoard({ params }: Ctx) {
  const competition = await loadPostaCompetition(params.id);
  return ok(await loadLiveBoardPayload(competition));
}

/** Datos del tablero en vivo de una posta americana (también los usa el panel del competidor). */
export async function loadLiveBoardPayload(competition: Competition) {
  const now = Date.now();
  const [teams, resultItems, locks] = await Promise.all([
    loadTeams(competition.id),
    loadResultItems(competition.id),
    loadActiveLockMap(competition.id, now),
  ]);
  const heats = await loadHeats(competition.id, new Set(teams.map((t) => t.id)));

  const results = new Map<string, BoardResult>();
  for (const item of resultItems) {
    if (!(item.SK as string).startsWith(prefixes.teamResult)) continue;
    results.set(item.teamId as string, {
      legs: (item.legs ?? []) as BoardResult['legs'],
      distanceMeters: (item.distanceMeters as number | undefined) ?? 0,
      timeMs: (item.timeMs as number | null | undefined) ?? null,
      status: (item.status as BoardResult['status'] | undefined) ?? 'OK',
      closed: Boolean(item.closed),
      manualPosition: (item.manualPosition as number | null | undefined) ?? null,
    });
  }

  const data = buildLiveBoardData({
    now,
    heats,
    teams,
    results,
    locks,
    teamAgeCategories: competition.teamAgeCategories,
  });
  return {
    serverNow: now,
    competition: publicCompetition(competition),
    laneCount: laneCountOf(competition),
    heats,
    ...data,
  };
}

/** Ticket de un solo uso para que el panel (o el monitor) abra el WebSocket. */
/**
 * Tablero en vivo para el público (sin login): mismo contenido que el del organizador pero sin quién cronometra
 * cada equipo. Solo posta americana. Incluye `phase` para avisar si todavía no empezó o ya terminó.
 */
export async function getPublicLiveBoard({ params }: Ctx) {
  const competition = await loadPostaCompetition(params.id);
  const board = stripPrivateBoardData(await loadLiveBoardPayload(competition));
  return ok({ ...board, phase: competitionPhase(competition.date, board.serverNow) });
}

/** Cuántos tickets de WebSocket puede pedir una IP por ventana (en una pileta muchos comparten el wifi). */
export const PUBLIC_TICKETS_PER_WINDOW = 300;
export const PUBLIC_TICKET_WINDOW_MS = 10 * 60 * 1000;

/** Ticket de un solo uso para que el público abra el WebSocket (recibe solo avisos de series y tablero). */
export async function publicWsTicket({ params, sourceIp }: Ctx) {
  const competition = await loadPostaCompetition(params.id);
  await rateLimit('wsticket', sourceIp ?? 'desconocida', PUBLIC_TICKETS_PER_WINDOW, PUBLIC_TICKET_WINDOW_MS);
  const issued = await issueTicket({ competitionId: competition.id, role: 'viewer', sessionId: null });
  return ok(issued);
}

export async function organizerWsTicket({ params, claims }: Ctx) {
  await loadCompetition(params.id);
  const issued = await issueTicket({
    competitionId: params.id,
    role: 'organizer',
    sessionId: (claims?.sub as string | undefined) ?? null,
  });
  return ok(issued);
}

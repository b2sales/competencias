import { randomUUID } from 'node:crypto';
import {
  DEFAULT_LANE_COUNT,
  clampLaneCount,
  type Competition,
  type Heat,
  type HeatLane,
  type HeatStatus,
  type TeamSchedule,
} from '@competencias/shared';
import {
  deleteItem,
  deleteKeys,
  getItem,
  putItem,
  putItemIf,
  queryPartition,
  updateFields,
  updateFieldsIf,
} from './db.js';
import { keys, prefixes } from './keys.js';

/** Persistencia de las series (HEAT#id) dentro de la partición de la competencia. */

function toHeat(item: Record<string, any>): Heat {
  return {
    id: item.id,
    order: item.order ?? 0,
    startTime: item.startTime ?? null,
    name: item.name,
    lanes: ((item.lanes ?? []) as HeatLane[]).map((entry) => ({ teamId: entry.teamId, lane: entry.lane ?? null })),
    status: (item.status ?? 'PENDING') as HeatStatus,
    startedAt: item.startedAt ?? null,
    endedAt: item.endedAt ?? null,
  };
}

/** Series de la competencia, ordenadas. Con `existingTeamIds` se descartan asignaciones a equipos borrados. */
export async function loadHeats(compId: string, existingTeamIds?: Set<string>): Promise<Heat[]> {
  const items = await queryPartition(keys.competitionPrefix(compId), prefixes.heat);
  const heats = items.map(toHeat);
  if (existingTeamIds) {
    for (const heat of heats) {
      heat.lanes = heat.lanes.filter((entry) => existingTeamIds.has(entry.teamId));
    }
  }
  return heats.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

export async function loadHeat(compId: string, heatId: string): Promise<Heat | null> {
  const k = keys.heat(compId, heatId);
  const item = await getItem(k.PK, k.SK);
  return item ? toHeat(item) : null;
}

export function laneCountOf(competition: Pick<Competition, 'laneCount'>): number {
  return clampLaneCount(competition.laneCount ?? DEFAULT_LANE_COUNT);
}

function heatItem(compId: string, heat: Heat) {
  return {
    ...keys.heat(compId, heat.id),
    entityType: 'HEAT',
    ...heat,
  };
}

/**
 * Guarda una serie pendiente nueva o editada. Falla (false) si mientras tanto la serie ya largó,
 * así un cronograma viejo nunca pisa una serie en marcha.
 */
export async function savePendingHeat(compId: string, heat: Heat): Promise<boolean> {
  return putItemIf(
    heatItem(compId, heat),
    'attribute_not_exists(PK) OR #status = :pending',
    { ':pending': 'PENDING' },
    { '#status': 'status' },
  );
}

export function createHeatId(): string {
  return randomUUID();
}

export async function deleteHeats(compId: string, heatIds: string[]): Promise<void> {
  await deleteKeys(heatIds.map((id) => keys.heat(compId, id)));
}

export async function deleteHeat(compId: string, heatId: string): Promise<void> {
  const k = keys.heat(compId, heatId);
  await deleteItem(k.PK, k.SK);
}

/** Guarda los equipos y carriles de una serie solo si sigue pendiente. */
export async function updatePendingLanes(compId: string, heatId: string, lanes: HeatLane[]): Promise<boolean> {
  const k = keys.heat(compId, heatId);
  return updateFieldsIf(k.PK, k.SK, { lanes }, '#status = :pending', { ':pending': 'PENDING' }, { '#status': 'status' });
}

/** PENDING -> RUNNING con la hora del servidor. Si dos personas tocan a la vez, gana una sola. */
export async function markHeatStarted(compId: string, heatId: string, now: number): Promise<boolean> {
  const k = keys.heat(compId, heatId);
  return updateFieldsIf(
    k.PK,
    k.SK,
    { status: 'RUNNING', startedAt: now, endedAt: null },
    '#status = :pending',
    { ':pending': 'PENDING' },
    { '#status': 'status' },
  );
}

export async function markHeatFinished(compId: string, heatId: string, now: number): Promise<boolean> {
  const k = keys.heat(compId, heatId);
  return updateFieldsIf(
    k.PK,
    k.SK,
    { status: 'FINISHED', endedAt: now },
    '#status = :running',
    { ':running': 'RUNNING' },
    { '#status': 'status' },
  );
}

/** Vuelve la serie a pendiente (largada por error). */
export async function markHeatPending(compId: string, heatId: string): Promise<void> {
  const k = keys.heat(compId, heatId);
  await updateFields(k.PK, k.SK, { status: 'PENDING', startedAt: null, endedAt: null });
}

/** Saca a un equipo de su serie (se usa al borrar el equipo). */
export async function removeTeamFromHeats(compId: string, teamId: string): Promise<void> {
  const heats = await loadHeats(compId);
  for (const heat of heats) {
    if (!heat.lanes.some((entry) => entry.teamId === teamId)) continue;
    const k = keys.heat(compId, heat.id);
    await updateFields(k.PK, k.SK, { lanes: heat.lanes.filter((entry) => entry.teamId !== teamId) });
  }
}

/** Dónde corre cada equipo (para mostrarlo en el celular del cronometrista). */
export function scheduleByTeam(heats: Heat[]): Map<string, TeamSchedule> {
  const map = new Map<string, TeamSchedule>();
  for (const heat of heats) {
    for (const entry of heat.lanes) {
      map.set(entry.teamId, {
        heatId: heat.id,
        order: heat.order,
        lane: entry.lane,
        startTime: heat.startTime,
        name: heat.name,
        status: heat.status,
      });
    }
  }
  return map;
}

/** Guardado directo de una serie (uso interno de pruebas y herramientas). */
export async function putHeat(compId: string, heat: Heat): Promise<void> {
  await putItem(heatItem(compId, heat));
}

import type { Heat, HeatLane } from './types.js';

/**
 * Series (heats) de una posta americana: horario, carril por equipo y reloj derivado de la largada.
 * Todo acá es lógica pura (sin AWS ni DOM) para usarla igual en backend y frontend.
 */

export const DEFAULT_LANE_COUNT = 5;
export const MAX_LANES = 12;

/* --------------------------------- Reloj ---------------------------------- */

/** Momento (hora del servidor) en que arranca la pasada siguiente: largada + suma de las pasadas ya cargadas. */
export function legStartFromHeat(heatStartedAt: number, legs: { timeMs: number }[]): number {
  return heatStartedAt + legs.reduce((acc, leg) => acc + leg.timeMs, 0);
}

export interface ScheduledClock {
  /** Inicio de la posta (igual a la largada de la serie). */
  postaStartedAt: number;
  /** Inicio de la pasada en curso; null si la posta está cerrada o se cumplió el tiempo. */
  legStartedAt: number | null;
  /** El tiempo de la posta ya se cumplió. */
  timeUp: boolean;
}

/**
 * Reloj de un equipo en una serie programada. Los dos instantes se devuelven en la misma base de
 * tiempo que `heatStartedAt` y `now` (los clientes pasan ambos en su reloj local ya corregido).
 */
export function scheduledClock(input: {
  heatStartedAt: number;
  legs: { timeMs: number }[];
  now: number;
  durationMs: number;
  closed: boolean;
}): ScheduledClock {
  const { heatStartedAt, legs, now, durationMs, closed } = input;
  const timeUp = now - heatStartedAt >= durationMs;
  return {
    postaStartedAt: heatStartedAt,
    legStartedAt: closed || timeUp ? null : legStartFromHeat(heatStartedAt, legs),
    timeUp,
  };
}

/* ------------------------------ Horarios ---------------------------------- */

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidStartTime(value: string | null | undefined): value is string {
  return typeof value === 'string' && TIME_PATTERN.test(value);
}

/** Suma minutos a un horario HH:MM (da la vuelta a las 24 h). */
export function addMinutesToTime(time: string, minutes: number): string {
  const match = time.match(TIME_PATTERN);
  if (!match) return time;
  const total = (Number(match[1]) * 60 + Number(match[2]) + Math.round(minutes)) % (24 * 60);
  const normalized = (total + 24 * 60) % (24 * 60);
  const hh = Math.floor(normalized / 60).toString().padStart(2, '0');
  const mm = (normalized % 60).toString().padStart(2, '0');
  return `${hh}:${mm}`;
}

/* ------------------------------- Carriles ---------------------------------- */

export function clampLaneCount(value: number | null | undefined): number {
  if (!value || !Number.isFinite(value)) return DEFAULT_LANE_COUNT;
  return Math.min(MAX_LANES, Math.max(1, Math.round(value)));
}

/** Números de carril de 1 a laneCount. */
export function laneNumbers(laneCount: number): number[] {
  return Array.from({ length: laneCount }, (_, i) => i + 1);
}

/** Verifica carriles de una serie. Devuelve el mensaje de error o null si está bien. */
export function validateHeatLanes(lanes: HeatLane[], laneCount: number): string | null {
  if (lanes.length > laneCount) {
    return `Hay ${lanes.length} equipos y solo ${laneCount} carriles`;
  }
  const used = new Set<number>();
  for (const entry of lanes) {
    if (entry.lane === null) continue;
    if (!Number.isInteger(entry.lane) || entry.lane < 1 || entry.lane > laneCount) {
      return `El carril ${entry.lane} no existe (hay ${laneCount} carriles)`;
    }
    if (used.has(entry.lane)) return `El carril ${entry.lane} está repetido`;
    used.add(entry.lane);
  }
  const teams = new Set<string>();
  for (const entry of lanes) {
    if (teams.has(entry.teamId)) return 'Un equipo está repetido dentro de la serie';
    teams.add(entry.teamId);
  }
  return null;
}

export interface ScheduleValidationInput {
  laneCount: number;
  /** Series a guardar (las pendientes). */
  heats: { lanes: HeatLane[] }[];
}

/**
 * Valida el cronograma completo.
 * @param existingTeamIds equipos que existen en la competencia
 * @param lockedTeamIds equipos que ya están en series largadas o finalizadas (no se pueden reubicar)
 */
export function validateSchedule(
  input: ScheduleValidationInput,
  existingTeamIds: Set<string>,
  lockedTeamIds: Set<string> = new Set(),
): string | null {
  if (!Number.isInteger(input.laneCount) || input.laneCount < 1 || input.laneCount > MAX_LANES) {
    return `La cantidad de carriles debe estar entre 1 y ${MAX_LANES}`;
  }
  const seen = new Set<string>();
  for (const heat of input.heats) {
    const problem = validateHeatLanes(heat.lanes, input.laneCount);
    if (problem) return problem;
    for (const entry of heat.lanes) {
      if (!existingTeamIds.has(entry.teamId)) return 'Hay un equipo que ya no existe en la competencia';
      if (lockedTeamIds.has(entry.teamId)) return 'Un equipo ya largó en otra serie y no se puede volver a asignar';
      if (seen.has(entry.teamId)) return 'Un equipo está asignado a más de una serie';
      seen.add(entry.teamId);
    }
  }
  return null;
}

/**
 * Mueve un equipo a un carril. Si el carril ya lo ocupa otro equipo, se intercambian
 * (el otro queda en el carril que dejó libre, o sin carril). `null` lo deja sin carril.
 */
export function assignLane(
  lanes: HeatLane[],
  teamId: string,
  targetLane: number | null,
  laneCount: number,
): HeatLane[] {
  const mover = lanes.find((entry) => entry.teamId === teamId);
  if (!mover) return lanes;
  if (targetLane !== null && (targetLane < 1 || targetLane > laneCount)) return lanes;
  if (mover.lane === targetLane) return lanes;
  const occupant = targetLane === null ? undefined : lanes.find((e) => e.lane === targetLane && e.teamId !== teamId);
  return lanes.map((entry) => {
    if (entry.teamId === teamId) return { ...entry, lane: targetLane };
    if (occupant && entry.teamId === occupant.teamId) return { ...entry, lane: mover.lane };
    return entry;
  });
}

/** Corre un equipo un carril hacia arriba (-1) o hacia abajo (+1), intercambiando con quien esté ahí. */
export function shiftLane(lanes: HeatLane[], teamId: string, direction: -1 | 1, laneCount: number): HeatLane[] {
  const mover = lanes.find((entry) => entry.teamId === teamId);
  if (!mover) return lanes;
  const from = mover.lane ?? (direction === 1 ? 0 : laneCount + 1);
  return assignLane(lanes, teamId, from + direction, laneCount);
}

/** Fisher-Yates con generador inyectable (en producción, crypto). */
export function shuffle<T>(items: T[], random: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(random() * (i + 1)));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/** Número al azar en [0, 1) con generador criptográfico si está disponible. */
export function secureRandom(): number {
  const cryptoApi = (globalThis as { crypto?: { getRandomValues?: (a: Uint32Array) => Uint32Array } }).crypto;
  if (cryptoApi?.getRandomValues) {
    const buffer = new Uint32Array(1);
    cryptoApi.getRandomValues(buffer);
    return buffer[0] / 0x1_0000_0000;
  }
  return Math.random();
}

/**
 * Sortea los carriles de una serie. Con `onlyUnassigned` respeta los carriles ya fijados y
 * sortea solo a los equipos sin carril entre los carriles libres.
 */
export function drawLanes(
  lanes: HeatLane[],
  laneCount: number,
  random: () => number = secureRandom,
  options: { onlyUnassigned?: boolean } = {},
): HeatLane[] {
  const fixed = options.onlyUnassigned ? lanes.filter((entry) => entry.lane !== null) : [];
  const fixedIds = new Set(fixed.map((entry) => entry.teamId));
  const taken = new Set(fixed.map((entry) => entry.lane as number));
  const free = laneNumbers(laneCount).filter((n) => !taken.has(n));
  const toDraw = lanes.filter((entry) => !fixedIds.has(entry.teamId));
  if (toDraw.length === 0 || toDraw.length > free.length) return lanes;
  const pool = shuffle(free, random);
  const assigned = new Map(toDraw.map((entry, index) => [entry.teamId, pool[index]]));
  return lanes.map((entry) => (assigned.has(entry.teamId) ? { ...entry, lane: assigned.get(entry.teamId)! } : entry));
}

/** Primer carril libre de la serie (o null si están todos ocupados). */
export function firstFreeLane(lanes: HeatLane[], laneCount: number): number | null {
  const used = new Set(lanes.map((entry) => entry.lane).filter((n): n is number => n !== null));
  return laneNumbers(laneCount).find((n) => !used.has(n)) ?? null;
}

/** Ordena las entradas de una serie por carril; los equipos sin carril quedan al final. */
export function sortByLane<T extends { lane: number | null }>(entries: T[]): T[] {
  return [...entries].sort((a, b) => (a.lane ?? Number.MAX_SAFE_INTEGER) - (b.lane ?? Number.MAX_SAFE_INTEGER));
}

/* --------------------------- Armado automático ---------------------------- */

export interface AutoScheduleOptions {
  teamIds: string[];
  laneCount: number;
  /** Horario de la primera serie (HH:MM). */
  firstStartTime: string | null;
  /** Minutos entre el inicio de una serie y la siguiente. */
  gapMinutes: number;
  /** false: los carriles quedan para sortear justo antes de largar. */
  assignLanes: boolean;
}

export interface AutoHeat {
  startTime: string | null;
  lanes: HeatLane[];
}

/** Reparte los equipos en series de `laneCount` equipos, con horarios escalonados. */
export function buildAutoSchedule(options: AutoScheduleOptions): AutoHeat[] {
  const { teamIds, laneCount, firstStartTime, gapMinutes, assignLanes } = options;
  const heats: AutoHeat[] = [];
  for (let start = 0, index = 0; start < teamIds.length; start += laneCount, index++) {
    const chunk = teamIds.slice(start, start + laneCount);
    heats.push({
      startTime: isValidStartTime(firstStartTime) ? addMinutesToTime(firstStartTime, index * gapMinutes) : null,
      lanes: chunk.map((teamId, position) => ({ teamId, lane: assignLanes ? position + 1 : null })),
    });
  }
  return heats;
}

/** Serie en la que está un equipo (o null si no está programado). */
export function findHeatOfTeam<T extends Pick<Heat, 'lanes'>>(heats: T[], teamId: string): T | null {
  return heats.find((heat) => heat.lanes.some((entry) => entry.teamId === teamId)) ?? null;
}

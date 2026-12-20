import {
  categoryKey,
  findHeatOfTeam,
  rankResults,
  swimmerForLeg,
  teamGenderLabel,
  type Heat,
  type Leg,
  type LiveBoardRankingGroup,
  type LiveBoardTeam,
  type ResultStatus,
  type Team,
  type TeamAgeCategory,
  type TeamGenderCategory,
} from '@competencias/shared';
import { LOCK_LEASE_MS, isLockActive, type TeamLock } from './lockLogic.js';

/** Resultado de posta tal como se guarda (solo lo que necesita el tablero en vivo). */
export interface BoardResult {
  legs: Leg[];
  distanceMeters: number;
  timeMs: number | null;
  status: ResultStatus;
  closed?: boolean;
  /** Puesto oficial cargado por el organizador. Si está, reemplaza al ranking por metros. */
  manualPosition?: number | null;
}

export interface BoardInput {
  now: number;
  heats: Heat[];
  teams: Team[];
  results: Map<string, BoardResult>;
  locks: Map<string, TeamLock>;
  teamAgeCategories: TeamAgeCategory[];
}

function swimmerName(team: Team, dni: string): string {
  const member = team.members.find((m) => m.dni === dni);
  return member ? `${member.firstName} ${member.lastName}` : 'Nadador';
}

/** Arma las filas por equipo del tablero y el ranking parcial por categoría. Lógica pura (sin AWS). */
export function buildLiveBoardData(input: BoardInput): {
  teams: LiveBoardTeam[];
  ranking: LiveBoardRankingGroup[];
  partial: boolean;
} {
  const { now, heats, teams, results, locks, teamAgeCategories } = input;

  const rows: LiveBoardTeam[] = teams.map((team) => {
    const heat = findHeatOfTeam(heats, team.id);
    const entry = heat?.lanes.find((l) => l.teamId === team.id) ?? null;
    const result = results.get(team.id);
    const legs = [...(result?.legs ?? [])].sort((a, b) => a.legNumber - b.legNumber);
    const lock = locks.get(team.id);
    const closed = Boolean(result?.closed);
    const ordered = [...team.members].sort((a, b) => a.order - b.order).map((m) => m.dni);
    const currentDni = closed ? null : swimmerForLeg(ordered, legs.length + 1);
    const last = legs[legs.length - 1];
    return {
      teamId: team.id,
      name: team.name,
      ageCategoryName: team.ageCategoryName,
      genderCategory: team.genderCategory,
      heatId: heat?.id ?? null,
      lane: entry?.lane ?? null,
      distanceMeters: result?.distanceMeters ?? 0,
      legsCount: legs.length,
      legs: legs.map((leg) => ({
        legNumber: leg.legNumber,
        swimmerName: swimmerName(team, leg.swimmerDni),
        distanceMeters: leg.distanceMeters,
        timeMs: leg.timeMs,
      })),
      currentSwimmer: currentDni ? swimmerName(team, currentDni) : null,
      lastLeg: last ? { swimmerName: swimmerName(team, last.swimmerDni), timeMs: last.timeMs } : null,
      closed,
      timekeeper: isLockActive(lock, now)
        ? {
            firstName: lock.firstName,
            lastName: lock.lastName,
            lastBeatAgeMs: Math.max(0, now - (lock.expiresAt - LOCK_LEASE_MS)),
          }
        : null,
      position: null,
      officialPosition: false,
    };
  });

  // Participan del ranking los equipos que ya largaron o que ya tienen pasadas.
  const started = new Set(
    heats.filter((h) => h.status !== 'PENDING').flatMap((h) => h.lanes.map((l) => l.teamId)),
  );
  const participating = rows.filter((row) => started.has(row.teamId) || row.legsCount > 0 || row.closed);

  const ranks = rankResults(
    participating.map((row) => {
      const result = results.get(row.teamId);
      return {
        id: row.teamId,
        categoryKey: categoryKey(
          teams.find((t) => t.id === row.teamId)?.ageCategoryId ?? null,
          row.genderCategory,
        ),
        status: result?.status ?? 'OK',
        // Posta americana: más metros primero; a igual distancia, menor tiempo.
        rank: [-row.distanceMeters, result?.timeMs ?? Number.MAX_SAFE_INTEGER],
      };
    }),
  );
  for (const row of participating) {
    const official = results.get(row.teamId)?.manualPosition;
    if (official != null && official > 0) {
      row.position = official;
      row.officialPosition = true;
    } else {
      row.position = ranks[row.teamId]?.positionInCategory ?? null;
    }
  }

  const groups = new Map<string, { sort: number; label: string; items: LiveBoardRankingGroup['teams'] }>();
  for (const row of participating) {
    if (row.position === null) continue;
    const team = teams.find((t) => t.id === row.teamId)!;
    const key = categoryKey(team.ageCategoryId, row.genderCategory);
    const index = teamAgeCategories.findIndex((c) => c.id === team.ageCategoryId);
    const gender = row.genderCategory === 'UNICA' ? '' : teamGenderLabel(row.genderCategory as TeamGenderCategory);
    const age = team.ageCategoryName ?? 'Sin categoría';
    const group = groups.get(key) ?? {
      sort: (index === -1 ? 999 : index) * 10 + genderOrder(row.genderCategory),
      label: gender ? `${age} · ${gender}` : age,
      items: [],
    };
    group.items.push({
      teamId: row.teamId,
      name: row.name,
      distanceMeters: row.distanceMeters,
      position: row.position,
      officialPosition: row.officialPosition,
      closed: row.closed,
    });
    groups.set(key, group);
  }

  const ranking: LiveBoardRankingGroup[] = [...groups.entries()]
    .sort((a, b) => a[1].sort - b[1].sort)
    .map(([key, group]) => ({
      key,
      label: group.label,
      teams: group.items.sort((a, b) => a.position - b.position),
    }));

  const partial = heats.some((h) => h.status !== 'FINISHED') || participating.some((row) => !row.closed);
  return { teams: rows, ranking, partial };
}

function genderOrder(category: string): number {
  return category === 'MASCULINA' ? 1 : category === 'FEMENINA' ? 2 : category === 'MIXTA' ? 3 : 0;
}

/**
 * Quita lo que solo le sirve al organizador (quién cronometra cada equipo) antes de mostrar el tablero al público.
 * Lógica pura: no modifica el tablero original.
 */
export function stripPrivateBoardData<T extends { teams: LiveBoardTeam[] }>(board: T): T {
  return { ...board, teams: board.teams.map((team) => ({ ...team, timekeeper: null })) };
}

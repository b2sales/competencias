import type { HeatStatus, LiveTeamState, PublicCompetition, Team, TeamResult, TeamSchedule } from '@competencias/shared';

/** Equipo que hoy tiene cronometrista. */
export interface TeamLockInfo {
  teamId: string;
  firstName: string;
  lastName: string;
  sessionId: string;
}

export interface ViewTeam extends Team {
  result: TeamResult | null;
  /** Serie y carril donde corre (solo posta americana programada). */
  schedule?: TeamSchedule | null;
}

/** Respuesta de GET .../teams/:teamId/heat. */
export interface HeatPayload {
  scheduled: boolean;
  heat: {
    id: string;
    order: number;
    name: string | null;
    startTime: string | null;
    status: HeatStatus;
    startedAt: number | null;
    lane: number | null;
  } | null;
  serverNow: number;
}

/** Texto corto de dónde corre un equipo: "Serie 10:30 · Carril 3". */
export function scheduleLabel(
  schedule: { name?: string | null; startTime: string | null; order: number; lane: number | null } | null | undefined,
): string {
  if (!schedule) return '';
  const heat = schedule.name || (schedule.startTime ? `Serie ${schedule.startTime}` : `Serie ${schedule.order}`);
  return `${heat} · ${schedule.lane ? `Carril ${schedule.lane}` : 'Carril a sortear'}`;
}

export interface ViewPayload {
  competition: PublicCompetition;
  teams: ViewTeam[];
  locks: TeamLockInfo[];
}

export type ClaimResponse =
  | { mode: 'write'; takenOver: boolean; live: LiveTeamState; liveAgeMs: number; serverNow: number }
  | { mode: 'readonly'; holder: { firstName: string; lastName: string }; serverNow: number };

/** Respuesta de GET .../teams/:teamId/live (lo que ve quien está en solo lectura). */
export interface LivePayload {
  team: Team;
  result: Pick<TeamResult, 'status' | 'legs' | 'extraMeters' | 'distanceMeters' | 'timeMs' | 'closed'> | null;
  holder: { firstName: string; lastName: string; isMe: boolean } | null;
  live: LiveTeamState | null;
  liveAgeMs: number;
  serverNow: number;
}

export function personName(person: { firstName: string; lastName: string }): string {
  return `${person.firstName} ${person.lastName}`.trim();
}

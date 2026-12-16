import type { LiveTeamState, PublicCompetition, Team, TeamResult } from '@competencias/shared';

/** Equipo que hoy tiene cronometrista. */
export interface TeamLockInfo {
  teamId: string;
  firstName: string;
  lastName: string;
  sessionId: string;
}

export interface ViewTeam extends Team {
  result: TeamResult | null;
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
  result: Pick<TeamResult, 'status' | 'legs' | 'extraMeters' | 'distanceMeters' | 'timeMs'> | null;
  holder: { firstName: string; lastName: string; isMe: boolean } | null;
  live: LiveTeamState | null;
  liveAgeMs: number;
  serverNow: number;
}

export function personName(person: { firstName: string; lastName: string }): string {
  return `${person.firstName} ${person.lastName}`.trim();
}

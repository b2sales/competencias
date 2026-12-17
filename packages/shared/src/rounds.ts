/**
 * Rondas de una competencia externa: el cronometrista elige uno o más equipos, largan todos juntos y,
 * cuando todos cierran, elige otros.
 */

/** Qué está pasando con un equipo de la ronda, visto desde este celular. */
export type TeamRoundState =
  /** Todavía no largó. */
  | 'idle'
  /** Largó y todavía no se cerró la posta. */
  | 'running'
  /** Posta cerrada. */
  | 'closed'
  /** Lo cronometra otra persona: se mira, pero no se toca ni arranca con la ronda. */
  | 'readonly';

export type RoundPhase =
  /** Eligiendo equipos. */
  | 'choosing'
  /** Equipos elegidos, esperando que cada tarjeta reserve su equipo. */
  | 'loading'
  /** Todo listo para largar. */
  | 'ready'
  /** Al menos un equipo largó y no todos cerraron. */
  | 'running'
  /** Todos los equipos que cronometro cerraron. */
  | 'finished';

export interface RoundInput {
  /** La selección ya se confirmó con "Cronometrar". */
  confirmed: boolean;
  teamIds: string[];
  states: Record<string, TeamRoundState | undefined>;
}

export function roundPhase({ confirmed, teamIds, states }: RoundInput): RoundPhase {
  if (!confirmed || teamIds.length === 0) return 'choosing';
  const current = teamIds.map((id) => states[id]);
  if (current.some((state) => state === undefined)) return 'loading';
  const mine = current.filter((state) => state !== 'readonly');
  if (mine.length === 0) return 'ready';
  if (mine.some((state) => state === 'running')) return 'running';
  if (mine.every((state) => state === 'closed')) return 'finished';
  return 'ready';
}

/** Equipos que arrancan con la largada grupal: solo los que cronometro y todavía no largaron. */
export function teamsToStart(teamIds: string[], states: Record<string, TeamRoundState | undefined>): string[] {
  return teamIds.filter((id) => states[id] === 'idle');
}

/** Estado de un equipo según su cronómetro local. */
export function teamRoundState(input: { closed: boolean; started: boolean }): TeamRoundState {
  if (input.closed) return 'closed';
  return input.started ? 'running' : 'idle';
}

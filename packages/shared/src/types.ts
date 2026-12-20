export type CompetitionType = 'POSTA_AMERICANA' | 'INDIVIDUAL_Y_POSTAS';
export type CompetitionStatus = 'OPEN' | 'CLOSED' | 'FINISHED';
export type AgeCalculationMode = 'COMPETITION_YEAR' | 'EXACT_DATE';
export type TeamGenderMode = 'NONE' | 'SPLIT';
export type Gender = 'M' | 'F';
export type ResultStatus = 'OK' | 'DNS' | 'DSQ';
export type EventKind = 'INDIVIDUAL' | 'POSTA';
export type TeamGenderCategory = 'MASCULINA' | 'FEMENINA' | 'MIXTA' | 'UNICA';
export type LegDistance = 50 | 100;

export const POSTA_AMERICANA_EVENT_ID = 'POSTA_AMERICANA';

export interface AgeCategory {
  id: string;
  name: string;
  minAge: number;
  maxAge: number;
}

export interface TeamAgeCategory {
  id: string;
  name: string;
  minSumAge: number;
  maxSumAge: number;
}

export interface CompetitionEvent {
  id: string;
  name: string;
  kind: EventKind;
  /** Distancia de la prueba (individual) o de cada pasada por defecto (posta). */
  distanceMeters: number;
  /** Cantidad de integrantes para postas. */
  teamSize?: number;
}

export interface Competition {
  id: string;
  name: string;
  type: CompetitionType;
  status: CompetitionStatus;
  /** Fecha de la competencia YYYY-MM-DD. */
  date: string;
  /** Último día para inscribirse YYYY-MM-DD. */
  registrationDeadline: string;
  location: string;
  description: string;
  /** HTML libre del afiche (sanitizado en el frontend). */
  posterHtml: string;
  ageCalculationMode: AgeCalculationMode;
  individualSplitByGender: boolean;
  individualAgeCategories: AgeCategory[];
  teamGenderMode: TeamGenderMode;
  teamSize: number;
  teamAgeCategories: TeamAgeCategory[];
  postaDurationMinutes: number;
  postaDefaultLegMeters: LegDistance;
  events: CompetitionEvent[];
  /** Cantidad de carriles de la pileta para armar series (solo posta americana; por defecto 5). */
  laneCount?: number;
  /**
   * Competencia en una pileta de terceros: se arma como una posta americana (inscripción, categorías, equipos)
   * pero sin series ni carriles. Los cronometristas eligen qué equipos cronometrar y largan a mano.
   */
  external?: boolean;
  /** Código de ingreso de cronometristas (ej. POST482150). Solo lo ve el organizador. */
  timekeeperCode?: string;
  createdAt: string;
  updatedAt: string;
}

/** Competencia sin datos reservados al organizador (la que ven cronometristas y público). */
export type PublicCompetition = Omit<Competition, 'timekeeperCode'>;

/** Persona que tomó los tiempos de un equipo. */
export interface TimekeeperInfo {
  firstName: string;
  lastName: string;
  /** Id de la sesión de ingreso (vacío si fue el organizador). */
  sessionId?: string;
  /** Mail del organizador, si fue él quien cronometró desde el panel. */
  organizerEmail?: string;
}

/** Estado de la aprobación de un cronometrista: sin aprobación del organizador no puede cronometrar. */
export type TimekeeperApprovalStatus = 'PENDING' | 'APPROVED' | 'REVOKED';

/** Cronometrista que ingresó con el código y espera (o ya tiene) la aprobación del organizador. */
export interface TimekeeperRequest {
  sessionId: string;
  firstName: string;
  lastName: string;
  status: TimekeeperApprovalStatus;
  requestedAt: string;
  decidedAt?: string;
  /** Equipos (carriles) que el organizador le asignó. Vacío: toma el que quede libre. */
  teamIds: string[];
}

/**
 * Estado en vivo de un equipo que se está cronometrando (para la vista de solo lectura).
 * Se publica como tiempos transcurridos (no como horas de reloj) para no depender de que
 * los relojes de los celulares estén sincronizados.
 */
export interface LiveTeamState {
  /** Ms transcurridos de la posta al momento de publicar (null si todavía no largó). */
  postaElapsedMs: number | null;
  /** Ms transcurridos de la pasada en curso (null si no hay pasada corriendo). */
  legElapsedMs: number | null;
  closed: boolean;
}

export interface Registration {
  dni: string;
  firstName: string;
  lastName: string;
  gender: Gender;
  /** YYYY-MM-DD */
  birthDate: string;
  computedAge: number;
  individualCategoryId: string | null;
  individualCategoryName: string | null;
  whatsapp?: string;
  trainingSchedule: string;
  time50mFreeMs: number | null;
  selectedEventIds: string[];
  /** Si el nadador ya pagó la inscripción en esta competencia. */
  paid?: boolean;
  registeredAt: string;
  updatedAt: string;
}

export interface TeamMember {
  dni: string;
  firstName: string;
  lastName: string;
  gender: Gender;
  age: number;
  order: number;
  legMeters: LegDistance;
  time50mFreeMs: number | null;
}

export interface Team {
  id: string;
  name: string;
  eventId: string;
  members: TeamMember[];
  totalAge: number;
  ageCategoryId: string | null;
  ageCategoryName: string | null;
  genderCategory: TeamGenderCategory;
  createdAt: string;
  updatedAt: string;
}

export interface Leg {
  legNumber: number;
  roundNumber: number;
  swimmerDni: string;
  distanceMeters: number;
  timeMs: number;
}

export interface IndividualResult {
  kind: 'IND';
  eventId: string;
  dni: string;
  status: ResultStatus;
  timeMs: number | null;
  categorySnapshot: CategorySnapshot;
  positionInCategory: number | null;
  overallPosition: number | null;
}

export interface TeamResult {
  kind: 'TEAM';
  eventId: string;
  teamId: string;
  status: ResultStatus;
  legs: Leg[];
  extraMeters: number;
  distanceMeters: number;
  /** Duración total de la posta en ms (cuando se cierra la posta). */
  timeMs: number | null;
  categorySnapshot: CategorySnapshot;
  /** Puesto oficial cargado manualmente por el organizador (ej. torneos interclubes). */
  manualPosition?: number | null;
  /** La posta fue cerrada por el cronometrista (se cargó el tiempo final). */
  closed?: boolean;
  /** Quien cargó por última vez los tiempos del equipo. */
  timedBy?: TimekeeperInfo | null;
  /** Todas las personas que cronometraron este equipo (sin repetir). */
  timekeepers?: TimekeeperInfo[];
  positionInCategory: number | null;
  overallPosition: number | null;
}

export interface CategorySnapshot {
  ageCategoryId: string | null;
  ageCategoryName: string | null;
  genderCategory: string;
}

/* ------------------------- Series (heats) y en vivo ------------------------- */

export type HeatStatus = 'PENDING' | 'RUNNING' | 'FINISHED';

/** Equipo de una serie con su carril (null = carril todavía sin sortear). */
export interface HeatLane {
  teamId: string;
  lane: number | null;
}

/** Serie de una posta americana: equipos que largan juntos. */
export interface Heat {
  id: string;
  order: number;
  /** Horario previsto HH:MM (informativo). */
  startTime: string | null;
  name?: string;
  lanes: HeatLane[];
  status: HeatStatus;
  /** Largada en hora del servidor (ms epoch). */
  startedAt: number | null;
  endedAt: number | null;
}

/** Dónde corre un equipo (lo ve su cronometrista). */
export interface TeamSchedule {
  heatId: string;
  order: number;
  lane: number | null;
  startTime: string | null;
  name?: string;
  status: HeatStatus;
}

export interface LiveBoardTimekeeper {
  firstName: string;
  lastName: string;
  /** Hace cuánto (ms) que el celular avisó que sigue activo. */
  lastBeatAgeMs: number;
}

/** Pasada ya nadada, para el seguimiento en vivo (sin DNI). */
export interface LiveBoardLeg {
  legNumber: number;
  swimmerName: string;
  distanceMeters: number;
  timeMs: number;
}

export interface LiveBoardTeam {
  teamId: string;
  name: string;
  ageCategoryName: string | null;
  genderCategory: TeamGenderCategory;
  heatId: string | null;
  lane: number | null;
  distanceMeters: number;
  legsCount: number;
  /** Pasadas en orden, de la primera a la última. */
  legs: LiveBoardLeg[];
  /** Nadador que está en el agua o sale ahora. */
  currentSwimmer: string | null;
  lastLeg: { swimmerName: string; timeMs: number } | null;
  /** La posta ya está cerrada. */
  closed: boolean;
  timekeeper: LiveBoardTimekeeper | null;
  /** Puesto mostrado: el oficial si el organizador lo cargó; si no, el parcial de su categoría. */
  position: number | null;
  /** El puesto viene de la carga oficial, no del ranking por metros. */
  officialPosition: boolean;
}

export interface LiveBoardRankingGroup {
  key: string;
  label: string;
  teams: { teamId: string; name: string; distanceMeters: number; position: number; officialPosition: boolean; closed: boolean }[];
}

/** Aviso en tiempo real por WebSocket: solo dice qué cambió, el cliente vuelve a pedir los datos. */
export type RealtimeMessage =
  | { type: 'heat'; serverNow: number; heatId?: string }
  | { type: 'board'; serverNow: number }
  | { type: 'locks'; serverNow: number; teamId: string }
  | { type: 'pong'; serverNow: number };

/** Todo lo que necesitan la pestaña En vivo y el monitor, en una sola respuesta. */
export interface LiveBoard {
  serverNow: number;
  competition: PublicCompetition;
  laneCount: number;
  heats: Heat[];
  teams: LiveBoardTeam[];
  ranking: LiveBoardRankingGroup[];
  /** Hay series sin terminar: el ranking es parcial. */
  partial: boolean;
}

/** Tablero para el público (sin login): igual al del organizador pero sin quién cronometra cada equipo. */
export interface PublicLiveBoard extends LiveBoard {
  /** Antes, durante o después del día de la competencia (hora argentina). */
  phase: 'before' | 'live' | 'after';
}

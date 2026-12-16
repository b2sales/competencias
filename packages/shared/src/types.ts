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
  /** Código de ingreso de cronometristas (ej. POST4821). Solo lo ve el organizador. */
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

import { z } from 'zod';
import { isIsoDate } from './age.js';
import { dniSchema, swimmerProfileInputSchema } from './schemas.js';
import type { SwimmerRanking, SwimmerStats } from './swimmerStats.js';
import type { CompetitionType, Gender, HeatStatus, ResultStatus, TeamGenderCategory } from './types.js';

/**
 * Panel del competidor: tipos de las respuestas de /api/me y lógica pura (ventana de 12 meses,
 * mejores marcas, verificación de la vinculación) que usan el backend y las pruebas.
 */

/* --------------------------------- Esquemas --------------------------------- */

/**
 * Vincula la cuenta con un DNI. Si el DNI ya está en el padrón alcanza con DNI + fecha de nacimiento;
 * si es nuevo hacen falta el resto de los datos (los valida el backend con swimmerProfileInputSchema).
 */
export const linkAccountSchema = z.object({
  dni: dniSchema,
  birthDate: z.string().refine(isIsoDate, 'Fecha inválida (formato AAAA-MM-DD)'),
  profile: swimmerProfileInputSchema.omit({ dni: true, birthDate: true }).partial().optional(),
});

export type LinkAccountInput = z.infer<typeof linkAccountSchema>;

/** Datos que el competidor puede editar de su propio perfil. */
export const meProfileUpdateSchema = z.object({
  whatsapp: z.string().trim().max(40).optional(),
  trainingSchedule: z.string().trim().max(300).optional(),
  time50mFreeTime: swimmerProfileInputSchema.shape.time50mFreeTime.optional(),
});

export type MeProfileUpdate = z.infer<typeof meProfileUpdateSchema>;

/* ---------------------------------- Tipos ----------------------------------- */

export interface MeProfile {
  dni: string;
  firstName: string;
  lastName: string;
  gender: Gender;
  birthDate: string;
  whatsapp: string;
  trainingSchedule: string;
  time50mFreeMs: number | null;
}

export interface MeStatus {
  linked: boolean;
  email: string | null;
  profile: MeProfile | null;
}

export interface MeHistoryRow {
  competitionId: string;
  competitionName: string;
  competitionDate: string;
  eventId: string;
  eventName: string;
  status: ResultStatus | string;
  timeMs: number | null;
  ageCategoryName: string | null;
}

export interface MePersonalBest {
  eventId: string;
  eventName: string;
  timeMs: number;
  competitionName: string;
  competitionDate: string;
}

export interface MeLeg {
  competitionId: string;
  competitionName: string;
  competitionDate: string;
  teamName: string;
  legNumber: number;
  roundNumber: number;
  distanceMeters: number;
  timeMs: number;
}

export interface MeLegSummary {
  distance: string;
  passes: number;
  best: number | null;
  worst: number | null;
  average: number | null;
}

export interface MeTeamRow {
  competitionId: string;
  competitionName: string;
  competitionDate: string;
  teamName: string;
  status: ResultStatus | string;
  distanceMeters: number;
  timeMs: number | null;
  manualPosition: number | null;
  ageCategoryName: string | null;
  genderCategory: TeamGenderCategory | string;
  teammates: string[];
  myLegs: { legNumber: number; distanceMeters: number; timeMs: number }[];
}

export interface MeUpcomingCompetition {
  id: string;
  name: string;
  type: CompetitionType;
  date: string;
  location: string;
  registrationDeadline: string;
  registrationOpen: boolean;
  registered: boolean;
  /** Pileta de terceros. */
  external?: boolean;
}

export interface MeParticipation {
  competitionId: string;
  competitionName: string;
  competitionDate: string;
  individualCategoryName: string | null;
  selectedEventIds: string[];
}

export interface MeGalleryNewsItem {
  mediaId: string;
  competitionId: string;
  competitionName: string;
  kind: 'image' | 'video' | null;
  contentType: string;
  fileName: string;
  createdAt: string;
  thumbUrl: string | null;
  /** Original, solo si todavía no hay miniatura. */
  viewUrl: string | null;
}

export interface MeGalleryNews {
  unseenCount: number;
  items: MeGalleryNewsItem[];
}

export interface MeDashboard {
  serverNow: number;
  today: string;
  profile: MeProfile;
  summary: {
    periodFrom: string;
    periodTo: string;
    participationsLastYear: number;
    participationsTotal: number;
    teamsTotal: number;
  };
  /** Competencias donde se inscribió, de la más reciente a la más antigua. */
  participations: MeParticipation[];
  personalBests: MePersonalBest[];
  history: MeHistoryRow[];
  legs: MeLeg[];
  legSummaries: MeLegSummary[];
  teams: MeTeamRow[];
  /** Resumen estadístico (mejores tiempos, evolución, edad, postas). */
  stats: SwimmerStats;
  /** Posición entre los nadadores (sin nombres de otros). Null si no hay datos. */
  ranking: SwimmerRanking | null;
  upcoming: MeUpcomingCompetition[];
}

export interface MeLiveCompetition {
  competitionId: string;
  name: string;
  date: string;
  type: CompetitionType;
  /** Posta americana con equipo armado: hay datos en vivo. */
  tracked: boolean;
  postaDurationMs: number;
  team: { id: string; name: string; members: string[] } | null;
  heat: {
    id: string;
    order: number;
    name: string | null;
    startTime: string | null;
    status: HeatStatus;
    startedAt: number | null;
    lane: number | null;
  } | null;
  board: {
    distanceMeters: number;
    legsCount: number;
    currentSwimmer: string | null;
    lastLeg: { swimmerName: string; timeMs: number } | null;
    legs: { legNumber: number; swimmerName: string; distanceMeters: number; timeMs: number }[];
    closed: boolean;
    position: number | null;
    officialPosition: boolean;
    categoryLabel: string | null;
    ranking: { teamId: string; name: string; distanceMeters: number; position: number; officialPosition: boolean; closed: boolean; mine: boolean }[];
    partial: boolean;
  } | null;
}

export interface MeLive {
  serverNow: number;
  today: string;
  competitions: MeLiveCompetition[];
}

/* ------------------------------ Lógica pura -------------------------------- */

function pad(n: number): string {
  return n.toString().padStart(2, '0');
}

/** Resta años a una fecha YYYY-MM-DD (el 29/02 pasa al 28/02 si el año destino no es bisiesto). */
export function subtractYears(isoDate: string, years: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const year = y - years;
  const lastDay = new Date(Date.UTC(year, m, 0)).getUTCDate();
  return `${year}-${pad(m)}-${pad(Math.min(d, lastDay))}`;
}

/** Ventana "último año": desde hoy menos 12 meses (exclusive) hasta hoy (inclusive). */
export function lastTwelveMonthsRange(today: string): { from: string; to: string } {
  return { from: subtractYears(today, 1), to: today };
}

export function isWithinLastTwelveMonths(date: string, today: string): boolean {
  const { from, to } = lastTwelveMonthsRange(today);
  return date > from && date <= to;
}

/** Cantidad de competencias ya realizadas (hasta hoy) y de las últimas 12 meses. Cada competencia cuenta una vez. */
export function countParticipations(
  competitionDates: { competitionId: string; date: string }[],
  today: string,
): { lastYear: number; total: number } {
  const seen = new Set<string>();
  let lastYear = 0;
  let total = 0;
  for (const entry of competitionDates) {
    if (seen.has(entry.competitionId) || entry.date > today) continue;
    seen.add(entry.competitionId);
    total += 1;
    if (isWithinLastTwelveMonths(entry.date, today)) lastYear += 1;
  }
  return { lastYear, total };
}

/** Mejor tiempo (el menor, solo resultados OK) por prueba. En empate se queda con el más antiguo. */
export function bestTimesByEvent<T extends { eventId: string; status: string; timeMs: number | null; competitionDate: string }>(
  rows: T[],
): Map<string, T> {
  const best = new Map<string, T>();
  for (const row of [...rows].sort((a, b) => a.competitionDate.localeCompare(b.competitionDate))) {
    if (row.status !== 'OK' || row.timeMs === null) continue;
    const current = best.get(row.eventId);
    if (!current || row.timeMs < (current.timeMs as number)) best.set(row.eventId, row);
  }
  return best;
}

/** Verifica la vinculación: la fecha de nacimiento tiene que coincidir con la del perfil existente. */
export function birthDateMatches(profileBirthDate: string | null | undefined, input: string): boolean {
  return Boolean(profileBirthDate) && profileBirthDate === input;
}

/** Competencias de hoy entre las que el competidor está inscripto (cualquiera que sea el tipo). */
export function pickTodayCompetitions<T extends { date: string }>(competitions: T[], today: string): T[] {
  return competitions.filter((c) => c.date === today);
}

/** Próximas competencias: desde hoy en adelante, la más cercana primero. */
export function sortUpcoming<T extends { date: string }>(competitions: T[], today: string): T[] {
  return competitions.filter((c) => c.date >= today).sort((a, b) => a.date.localeCompare(b.date));
}

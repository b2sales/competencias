const TEACHER_KEY = 'competencias.teacherSession';
const TIMEKEEPER_NAME_KEY = 'competencias.timekeeperName';

/** Sesión del cronometrista: ingresó con el código de una competencia y dijo quién es. */
export interface TeacherSession {
  token: string;
  expiresAt: number;
  firstName: string;
  lastName: string;
  /** Identifica a esta persona en este celular (cambia en cada ingreso). */
  sessionId: string;
  competitionId: string;
  competitionName: string;
}

export function getTeacherSession(): TeacherSession | null {
  try {
    const raw = localStorage.getItem(TEACHER_KEY);
    if (!raw) return null;
    const session = JSON.parse(raw) as TeacherSession;
    if (Date.now() > session.expiresAt || !session.competitionId || !session.sessionId) {
      localStorage.removeItem(TEACHER_KEY);
      return null;
    }
    return session;
  } catch {
    return null;
  }
}

export function saveTeacherSession(session: TeacherSession): void {
  localStorage.setItem(TEACHER_KEY, JSON.stringify(session));
  rememberTimekeeperName(session.firstName, session.lastName);
}

export function clearTeacherSession(): void {
  localStorage.removeItem(TEACHER_KEY);
}

/** Nombre y apellido usados en este celular, para no volver a escribirlos al reingresar. */
export function rememberedTimekeeperName(): { firstName: string; lastName: string } {
  try {
    const raw = localStorage.getItem(TIMEKEEPER_NAME_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { firstName?: string; lastName?: string };
      return { firstName: parsed.firstName ?? '', lastName: parsed.lastName ?? '' };
    }
  } catch {
    // Datos corruptos: se ignoran.
  }
  return { firstName: '', lastName: '' };
}

function rememberTimekeeperName(firstName: string, lastName: string): void {
  localStorage.setItem(TIMEKEEPER_NAME_KEY, JSON.stringify({ firstName, lastName }));
}

/** Último DNI usado en el QR de inscripción (para no volver a escribirlo en ese celular). */
export function rememberedDni(): string {
  return localStorage.getItem('competencias.lastDni') ?? '';
}

export function rememberDni(dni: string): void {
  localStorage.setItem('competencias.lastDni', dni);
}

const TEACHER_KEY = 'competencias.teacherSession';

export interface TeacherSession {
  token: string;
  expiresAt: number;
  firstName: string;
  lastName: string;
}

export function getTeacherSession(): TeacherSession | null {
  try {
    const raw = localStorage.getItem(TEACHER_KEY);
    if (!raw) return null;
    const session = JSON.parse(raw) as TeacherSession;
    if (Date.now() > session.expiresAt) {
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
}

export function clearTeacherSession(): void {
  localStorage.removeItem(TEACHER_KEY);
}

/** Último DNI usado en el QR de inscripción (para no volver a escribirlo en ese celular). */
export function rememberedDni(): string {
  return localStorage.getItem('competencias.lastDni') ?? '';
}

export function rememberDni(dni: string): void {
  localStorage.setItem('competencias.lastDni', dni);
}

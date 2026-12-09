import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { SignJWT, jwtVerify } from 'jose';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { endOfDayAfterCompetition } from '@competencias/shared';
import { unauthorized } from './http.js';

/**
 * Autenticación de profesores (cronometristas) sin contraseña.
 * - Código de 6 dígitos por mail, guardado como HMAC (nunca en texto plano).
 * - Sesión JWT firmada con la clave guardada en Secrets Manager.
 * Los organizadores usan Cognito; su JWT llega validado por API Gateway.
 */

const ISSUER = 'competencias-natacion';
const CODE_TTL_SECONDS = 15 * 60;
export const MAX_CODE_ATTEMPTS = 5;

let cachedSecret: string | null = null;

export async function getSessionSecret(): Promise<string> {
  if (cachedSecret) return cachedSecret;
  const arn = process.env.SESSION_SECRET_ARN;
  if (!arn) throw new Error('SESSION_SECRET_ARN no configurado');
  const client = new SecretsManagerClient({});
  const result = await client.send(new GetSecretValueCommand({ SecretId: arn }));
  if (!result.SecretString) throw new Error('El secreto de sesión está vacío');
  cachedSecret = result.SecretString;
  return cachedSecret;
}

/* ------------------------------ Códigos -------------------------------- */

export function generateLoginCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

export function hashLoginCode(secret: string, teacherId: string, code: string): string {
  return createHmac('sha256', secret).update(`${teacherId}:${code}`).digest('hex');
}

export function codesMatch(expectedHash: string, actualHash: string): boolean {
  const a = Buffer.from(expectedHash, 'hex');
  const b = Buffer.from(actualHash, 'hex');
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

export function loginCodeExpiry(nowMs: number = Date.now()): { expiresAt: number; ttl: number } {
  const expiresAt = nowMs + CODE_TTL_SECONDS * 1000;
  return { expiresAt, ttl: Math.floor(expiresAt / 1000) };
}

/* ------------------------------ Sesiones ------------------------------- */

/**
 * Calcula el vencimiento de la sesión: fin del día siguiente a la competencia asignada
 * más lejana que aún no venció. Si no hay competencias vigentes, 1 hora.
 */
export function sessionExpiry(competitionDates: string[], nowMs: number = Date.now()): number {
  const upcomingEnds = competitionDates
    .map((date) => endOfDayAfterCompetition(date))
    .filter((end) => end >= nowMs);
  return upcomingEnds.length > 0 ? Math.max(...upcomingEnds) : nowMs + 60 * 60 * 1000;
}

export async function signTeacherSession(
  secret: string,
  teacherId: string,
  competitionDates: string[],
  nowMs: number = Date.now(),
): Promise<{ token: string; expiresAt: number }> {
  const expiresAt = sessionExpiry(competitionDates, nowMs);
  const token = await new SignJWT({ typ: 'timekeeper' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(ISSUER)
    .setSubject(teacherId)
    .setIssuedAt(Math.floor(nowMs / 1000))
    .setExpirationTime(Math.floor(expiresAt / 1000))
    .sign(new TextEncoder().encode(secret));
  return { token, expiresAt };
}

/** Devuelve el teacherId si el token es válido para esta clave; si no, lanza 401. */
export async function verifyTeacherSession(secret: string, authorization: string | undefined): Promise<string> {
  const match = (authorization ?? '').match(/^Bearer\s+(.+)$/i);
  if (!match) throw unauthorized('Falta el token de sesión');
  try {
    const { payload } = await jwtVerify(match[1], new TextEncoder().encode(secret), {
      issuer: ISSUER,
    });
    if (payload.typ !== 'timekeeper' || typeof payload.sub !== 'string') {
      throw new Error('Token de otro tipo');
    }
    return payload.sub;
  } catch {
    throw unauthorized('La sesión venció o no es válida. Volvé a ingresar con tu mail.');
  }
}

/* --------------------- Wrappers con secreto de AWS ---------------------- */

export async function hashLoginCodeWithSecret(teacherId: string, code: string): Promise<string> {
  return hashLoginCode(await getSessionSecret(), teacherId, code);
}

export async function issueTeacherSession(teacherId: string, competitionDates: string[]) {
  return signTeacherSession(await getSessionSecret(), teacherId, competitionDates);
}

export async function verifyTeacherToken(authorization: string | undefined): Promise<string> {
  return verifyTeacherSession(await getSessionSecret(), authorization);
}

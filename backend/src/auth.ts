import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { createHmac } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { endOfDayAfterCompetition } from '@competencias/shared';
import { unauthorized } from './http.js';

/**
 * Autenticación de cronometristas sin cuenta: ingresan con el código de la competencia y su nombre.
 * - Sesión JWT firmada con la clave guardada en Secrets Manager.
 * - El `sessionId` se deriva de la competencia y el nombre: identifica a la persona aunque reingrese.
 * Los organizadores usan Cognito; su JWT llega validado por API Gateway.
 */

const ISSUER = 'competencias-natacion';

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

/* ------------------------------ Sesiones ------------------------------- */

/** Quién es el cronometrista y a qué competencia entró. */
export interface TimekeeperSession {
  sessionId: string;
  competitionId: string;
  firstName: string;
  lastName: string;
}

function normalizePersonName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Identidad estable de un cronometrista: sale de la competencia y su nombre y apellido (HMAC con el secreto).
 * Si tiene que volver a ingresar (cache borrado, otro celular) recupera su propio equipo reservado
 * y en el registro de quién cronometró no aparece duplicado.
 */
export function deriveSessionId(secret: string, competitionId: string, firstName: string, lastName: string): string {
  const input = `${competitionId}|${normalizePersonName(firstName)}|${normalizePersonName(lastName)}`;
  return createHmac('sha256', secret).update(input).digest('hex').slice(0, 32);
}

/** La sesión vence al fin del día siguiente a la competencia. */
export function sessionExpiry(competitionDate: string): number {
  return endOfDayAfterCompetition(competitionDate);
}

export async function signTimekeeperSession(
  secret: string,
  session: TimekeeperSession,
  competitionDate: string,
  nowMs: number = Date.now(),
): Promise<{ token: string; expiresAt: number }> {
  const expiresAt = sessionExpiry(competitionDate);
  const token = await new SignJWT({
    typ: 'timekeeper',
    cid: session.competitionId,
    fn: session.firstName,
    ln: session.lastName,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(ISSUER)
    .setSubject(session.sessionId)
    .setIssuedAt(Math.floor(nowMs / 1000))
    .setExpirationTime(Math.floor(expiresAt / 1000))
    .sign(new TextEncoder().encode(secret));
  return { token, expiresAt };
}

/** Devuelve la sesión si el token es válido para esta clave; si no, lanza 401. */
export async function verifyTimekeeperSession(
  secret: string,
  authorization: string | undefined,
): Promise<TimekeeperSession> {
  const match = (authorization ?? '').match(/^Bearer\s+(.+)$/i);
  if (!match) throw unauthorized('Falta el token de sesión');
  try {
    const { payload } = await jwtVerify(match[1], new TextEncoder().encode(secret), {
      issuer: ISSUER,
    });
    if (
      payload.typ !== 'timekeeper' ||
      typeof payload.sub !== 'string' ||
      typeof payload.cid !== 'string' ||
      typeof payload.fn !== 'string' ||
      typeof payload.ln !== 'string'
    ) {
      throw new Error('Token de otro tipo');
    }
    return { sessionId: payload.sub, competitionId: payload.cid, firstName: payload.fn, lastName: payload.ln };
  } catch {
    throw unauthorized('La sesión venció o no es válida. Volvé a ingresar con el código de la competencia.');
  }
}

/* --------------------- Wrappers con secreto de AWS ---------------------- */

export async function issueTimekeeperSession(session: TimekeeperSession, competitionDate: string) {
  return signTimekeeperSession(await getSessionSecret(), session, competitionDate);
}

export async function verifyTimekeeperToken(authorization: string | undefined): Promise<TimekeeperSession> {
  return verifyTimekeeperSession(await getSessionSecret(), authorization);
}

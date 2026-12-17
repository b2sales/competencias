import { isTimekeepingWindowOpen, timekeeperLoginSchema } from '@competencias/shared';
import { type Ctx } from './context.js';
import { getItem, incrementField, putItem } from '../db.js';
import { keys } from '../keys.js';
import { loadCompetition } from '../domain.js';
import { getApprovalStatus } from '../timekeeperApproval.js';
import { deriveSessionId, getSessionSecret, issueTimekeeperSession } from '../auth.js';
import { ApiError, forbidden, ok, tooManyRequests, unauthorized } from '../http.js';

/** Intentos fallidos permitidos por IP en la ventana (varios cronometristas comparten wifi). */
export const MAX_FAILED_LOGINS = 10;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;

const WRONG_CODE = 'Código incorrecto. Pedíselo al organizador.';

async function failedAttempts(ip: string, now: number): Promise<number> {
  const k = keys.loginAttempts(ip);
  const item = await getItem(k.PK, k.SK);
  if (!item || (item.windowEndsAt as number) <= now) return 0;
  return (item.count as number) ?? 0;
}

async function registerFailure(ip: string, now: number): Promise<void> {
  const k = keys.loginAttempts(ip);
  const item = await getItem(k.PK, k.SK);
  if (item && (item.windowEndsAt as number) > now) {
    await incrementField(k.PK, k.SK, 'count', 1);
    return;
  }
  const windowEndsAt = now + LOGIN_WINDOW_MS;
  await putItem({
    ...k,
    entityType: 'LOGIN_ATTEMPTS',
    count: 1,
    windowEndsAt,
    ttl: Math.ceil(windowEndsAt / 1000) + 3600,
  });
}

/**
 * Ingreso del cronometrista: código de la competencia + nombre y apellido.
 * No hay cuentas: la identidad sale de la competencia y el nombre, así quien reingresa recupera lo suyo.
 */
export async function login({ body, sourceIp }: Ctx) {
  const input = timekeeperLoginSchema.parse(body);
  const ip = sourceIp ?? 'desconocida';
  const now = Date.now();

  if ((await failedAttempts(ip, now)) >= MAX_FAILED_LOGINS) {
    throw tooManyRequests('Demasiados intentos con un código incorrecto. Esperá unos minutos y probá de nuevo.');
  }

  const fail = async () => {
    await registerFailure(ip, now);
    return unauthorized(WRONG_CODE);
  };

  const lookupKey = keys.timekeeperCodeLookup(input.code);
  const lookup = await getItem(lookupKey.PK, lookupKey.SK);
  if (!lookup) throw await fail();

  let competition;
  try {
    competition = await loadCompetition(lookup.competitionId as string);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) throw await fail();
    throw error;
  }
  if (competition.timekeeperCode !== input.code) throw await fail();

  if (!isTimekeepingWindowOpen(competition.date, now)) {
    throw forbidden('El cronometraje se habilita el día de la competencia y vence al día siguiente');
  }

  const session = {
    sessionId: deriveSessionId(await getSessionSecret(), competition.id, input.firstName, input.lastName),
    competitionId: competition.id,
    firstName: input.firstName,
    lastName: input.lastName,
  };
  const issued = await issueTimekeeperSession(session, competition.date);
  // El código solo da entrada: la persona queda como solicitud pendiente hasta que el organizador la apruebe
  // (en una competencia externa se aprueba sola).
  const approval = await getApprovalStatus(competition.id, session, now, Boolean(competition.external));

  return ok({
    token: issued.token,
    expiresAt: issued.expiresAt,
    approval,
    timekeeper: { firstName: input.firstName, lastName: input.lastName, sessionId: session.sessionId },
    competition: {
      id: competition.id,
      name: competition.name,
      date: competition.date,
      location: competition.location,
      external: Boolean(competition.external),
    },
  });
}
import {
  requestCodeSchema,
  verifyCodeSchema,
  type Competition,
} from '@competencias/shared';
import { type Ctx } from './context.js';
import { deleteItem, getItem, putItem, queryGsi1, updateFields } from '../db.js';
import { keys, gsi } from '../keys.js';
import { stripKeys } from '../domain.js';
import {
  MAX_CODE_ATTEMPTS,
  codesMatch,
  generateLoginCode,
  hashLoginCodeWithSecret,
  issueTeacherSession,
  loginCodeExpiry,
} from '../auth.js';
import { sendLoginCodeEmail } from '../email.js';
import { ok, unauthorized } from '../http.js';

const GENERIC_SENT = 'Si el mail está registrado, te enviamos un código.';

async function findTeacherByEmail(email: string) {
  const lookupKey = keys.teacherEmailLookup(email);
  const lookup = await getItem(lookupKey.PK, lookupKey.SK);
  if (!lookup) return null;
  const profileKey = keys.teacher(lookup.teacherId);
  const profile = await getItem(profileKey.PK, profileKey.SK);
  return profile ? { id: lookup.teacherId as string, profile } : null;
}

/**
 * Paso 1: envía un código de 6 dígitos al mail del profesor.
 * Responde siempre lo mismo para no revelar qué mails están cargados.
 */
export async function requestCode({ body }: Ctx) {
  const { email } = requestCodeSchema.parse(body);
  const teacher = await findTeacherByEmail(email);

  if (teacher && teacher.profile.active) {
    const code = generateLoginCode();
    const codeHash = await hashLoginCodeWithSecret(teacher.id, code);
    const { expiresAt, ttl } = loginCodeExpiry();
    const k = keys.teacherLoginCode(teacher.id);
    // Cada pedido reemplaza al anterior: un único código vigente por profesor.
    await putItem({
      ...k,
      entityType: 'LOGIN_CODE',
      codeHash,
      expiresAt,
      ttl,
      attempts: 0,
    });
    await sendLoginCodeEmail(email, teacher.profile.firstName, code);
  }

  return ok({ message: GENERIC_SENT });
}

/**
 * Paso 2: valida el código y emite la sesión del cronometrista.
 * La sesión vence al fin del día siguiente a la competencia asignada.
 */
export async function verifyCode({ body }: Ctx) {
  const { email, code } = verifyCodeSchema.parse(body);
  const invalid = () => unauthorized('Código incorrecto o vencido');

  const teacher = await findTeacherByEmail(email);
  if (!teacher || !teacher.profile.active) throw invalid();

  const k = keys.teacherLoginCode(teacher.id);
  const stored = await getItem(k.PK, k.SK);
  if (!stored || Date.now() > (stored.expiresAt as number)) {
    throw unauthorized('El código venció. Pedí uno nuevo.');
  }
  if ((stored.attempts as number) >= MAX_CODE_ATTEMPTS) {
    throw unauthorized('Demasiados intentos. Pedí un código nuevo.');
  }

  const actualHash = await hashLoginCodeWithSecret(teacher.id, code);
  if (!codesMatch(stored.codeHash as string, actualHash)) {
    await updateFields(k.PK, k.SK, { attempts: (stored.attempts as number) + 1 });
    throw invalid();
  }

  // Código usado: se invalida inmediatamente.
  await deleteItem(k.PK, k.SK);

  const competitions = (await queryGsi1(gsi.competitions))
    .map((item) => stripKeys<Competition>(item))
    .filter((c) => c.timekeeperIds.includes(teacher.id));

  const session = await issueTeacherSession(
    teacher.id,
    competitions.map((c) => c.date),
  );

  return ok({
    token: session.token,
    expiresAt: session.expiresAt,
    teacher: {
      firstName: teacher.profile.firstName,
      lastName: teacher.profile.lastName,
    },
  });
}

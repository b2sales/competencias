import {
  dniSchema,
  parseSwimTime,
  registrationInputSchema,
  todayART,
  type Competition,
  type Registration,
} from '@competencias/shared';
import { type Ctx } from './context.js';
import { assertSelectedEvents, deriveRegistration, loadCompetition, publicCompetition } from '../domain.js';
import { getItem, isConditionalCheckFailed, putItem } from '../db.js';
import { keys, gsi } from '../keys.js';
import { conflict, notFound, ok } from '../http.js';

export function isRegistrationOpen(competition: Competition): boolean {
  return competition.status === 'OPEN' && todayART() <= competition.registrationDeadline;
}

/** Datos públicos de la competencia para la pantalla del QR. */
export async function getPublicCompetition({ params }: Ctx) {
  const competition = await loadCompetition(params.id);
  return ok({
    competition: publicCompetition(competition),
    registrationOpen: isRegistrationOpen(competition),
  });
}

/**
 * Perfil recordado del nadador por DNI, para autocompletar la inscripción.
 * Devuelve { profile: null } si nunca se anotó (el formulario queda vacío).
 */
export async function getSwimmerProfile({ params }: Ctx) {
  const dni = dniSchema.parse(params.dni);
  const k = keys.swimmerProfile(dni);
  const profile = await getItem(k.PK, k.SK);
  if (!profile) return ok({ profile: null });
  return ok({
    profile: {
      dni,
      firstName: profile.firstName,
      lastName: profile.lastName,
      gender: profile.gender,
      birthDate: profile.birthDate,
      whatsapp: profile.whatsapp ?? '',
      trainingSchedule: profile.trainingSchedule ?? '',
      time50mFreeMs: profile.time50mFreeMs ?? null,
    },
  });
}

/** Inscripción pública desde el QR. Valida fecha límite, cupo por DNI y categorías. */
export async function registerSwimmer({ params, body }: Ctx) {
  const competition = await loadCompetition(params.id);
  if (!isRegistrationOpen(competition)) {
    throw conflict('Las inscripciones para esta competencia están cerradas');
  }

  const input = registrationInputSchema.parse(body);
  assertSelectedEvents(competition, input.selectedEventIds);

  const now = new Date().toISOString();
  const registration: Registration = {
    dni: input.dni,
    firstName: input.firstName,
    lastName: input.lastName,
    gender: input.gender,
    birthDate: input.birthDate,
    whatsapp: input.whatsapp,
    trainingSchedule: input.trainingSchedule,
    time50mFreeMs: parseSwimTime(input.time50mFreeTime),
    selectedEventIds: input.selectedEventIds,
    // La inscripción desde el QR nunca nace pagada: el pago lo marca el organizador.
    paid: false,
    registeredAt: now,
    updatedAt: now,
    ...deriveRegistration(competition, input),
  };

  try {
    await putItem(
      {
        ...keys.registration(competition.id, input.dni),
        entityType: 'REGISTRATION',
        GSI1PK: gsi.swimmerPartition(input.dni),
        GSI1SK: `REG#${competition.date}#${competition.id}`,
        ...registration,
      },
      { ifNotExists: true },
    );
  } catch (error) {
    if (isConditionalCheckFailed(error)) {
      throw conflict('Ese DNI ya está inscripto en esta competencia.');
    }
    throw error;
  }

  // Recordamos los datos del nadador para la próxima competencia (autocompletado por DNI).
  await putItem({
    ...keys.swimmerProfile(input.dni),
    entityType: 'SWIMMER',
    GSI1PK: gsi.swimmers,
    GSI1SK: `${input.lastName.toUpperCase()}#${input.firstName.toUpperCase()}#${input.dni}`,
    dni: input.dni,
    firstName: input.firstName,
    lastName: input.lastName,
    gender: input.gender,
    birthDate: input.birthDate,
    whatsapp: input.whatsapp,
    trainingSchedule: input.trainingSchedule,
    time50mFreeMs: registration.time50mFreeMs,
    updatedAt: now,
  });

  return ok({ registration }, 201);
}

import { formatSwimTime, parseSwimTime, swimmerProfileInputSchema, type SwimmerProfileInput } from '@competencias/shared';
import { type Ctx } from './context.js';
import { batchGetItems, getItem, queryGsi1, updateFields } from '../db.js';
import { keys, gsi } from '../keys.js';
import { applyCompetitionRules, loadCompetition, stripKeys } from '../domain.js';
import { saveSwimmerProfile } from '../swimmerProfile.js';
import { conflict, notFound, ok } from '../http.js';

export interface SwimmerView {
  dni: string;
  firstName: string;
  lastName: string;
  gender: 'M' | 'F';
  birthDate: string;
  whatsapp: string;
  trainingSchedule: string;
  time50mFreeMs: number | null;
  updatedAt: string | null;
}

function toView(item: Record<string, any>): SwimmerView {
  return {
    dni: String(item.dni),
    firstName: item.firstName,
    lastName: item.lastName,
    gender: item.gender,
    birthDate: item.birthDate,
    whatsapp: item.whatsapp ?? '',
    trainingSchedule: item.trainingSchedule ?? '',
    time50mFreeMs: item.time50mFreeMs ?? null,
    updatedAt: item.updatedAt ?? null,
  };
}

function toProfileData(input: SwimmerProfileInput) {
  return {
    dni: input.dni,
    firstName: input.firstName,
    lastName: input.lastName,
    gender: input.gender,
    birthDate: input.birthDate,
    whatsapp: input.whatsapp,
    trainingSchedule: input.trainingSchedule,
    time50mFreeMs: parseSwimTime(input.time50mFreeTime),
  };
}

/** Cuenta (mail de Cognito/Google) vinculada a un DNI. */
export interface AccountView {
  email: string | null;
  linkedAt: string | null;
  /** Último ingreso al panel del competidor (null si todavía no se registró). */
  lastSeenAt: string | null;
}

/** Datos de la cuenta vinculada a partir del ítem `SWIMMER#dni / ACCOUNT` (null = sin cuenta). */
export function toAccountView(item: Record<string, any> | null | undefined): AccountView | null {
  if (!item) return null;
  return {
    email: (item.email as string | null | undefined) ?? null,
    linkedAt: (item.linkedAt as string | undefined) ?? null,
    lastSeenAt: (item.lastSeenAt as string | undefined) ?? null,
  };
}

/** Padrón global de nadadores con su cuenta vinculada (si la tiene), ordenado por apellido y nombre. */
export async function listSwimmers() {
  const items = await queryGsi1(gsi.swimmers);
  const views = items
    .map((item) => toView(stripKeys<Record<string, any>>(item)))
    .sort((a, b) => `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`, 'es'));
  const accounts = await batchGetItems(views.map((v) => keys.swimmerAccount(v.dni)));
  const accountByPk = new Map(accounts.map((a) => [a.PK, a]));
  const swimmers = views.map((view) => ({
    ...view,
    account: toAccountView(accountByPk.get(keys.swimmerAccount(view.dni).PK)),
  }));
  return ok({ swimmers });
}

/** Alta manual de un nadador en el padrón (sin pasar por una competencia). */
export async function createSwimmer({ body }: Ctx) {
  const input = swimmerProfileInputSchema.parse(body);
  const existing = await getItem(keys.swimmerProfile(input.dni).PK, keys.swimmerProfile(input.dni).SK);
  if (existing) throw conflict('Ya hay un nadador cargado con ese DNI. Editalo desde la lista.');
  await saveSwimmerProfile(toProfileData(input));
  return ok({ swimmer: await readSwimmer(input.dni) }, 201);
}

/** Edición de un nadador del padrón. El DNI de la ruta manda sobre el del body. */
export async function updateSwimmer({ params, body }: Ctx) {
  return ok({ swimmer: await updateSwimmerProfile(params.dni, (body ?? {}) as Record<string, unknown>) });
}

/**
 * Actualiza el perfil de un nadador con los campos de `patch` y lo propaga a sus inscripciones.
 * Lo usan el organizador (cualquier campo) y el competidor (solo contacto, horario y 50 m libre).
 */
export async function updateSwimmerProfile(dni: string, patch: Record<string, unknown>): Promise<SwimmerView> {
  const k = keys.swimmerProfile(dni);
  const existing = await getItem(k.PK, k.SK);
  if (!existing) throw notFound('No existe un nadador con ese DNI');

  const merged = {
    firstName: existing.firstName,
    lastName: existing.lastName,
    gender: existing.gender,
    birthDate: existing.birthDate,
    whatsapp: existing.whatsapp ?? '',
    trainingSchedule: existing.trainingSchedule ?? '',
    time50mFreeTime: existing.time50mFreeMs ? formatSwimTime(existing.time50mFreeMs) : '',
    ...patch,
    dni,
  };
  const input = swimmerProfileInputSchema.parse(merged);
  const data = toProfileData(input);
  await saveSwimmerProfile(data);

  // Propaga los cambios a todas las inscripciones existentes de este nadador
  // para que sea indistinto editarlo desde Nadadores o desde una competencia.
  const regItems = await queryGsi1(gsi.swimmerPartition(dni), 'REG#');
  const now = new Date().toISOString();
  const affectedCompIds = new Set<string>();
  for (const reg of regItems) {
    await updateFields(reg.PK, reg.SK, {
      firstName: data.firstName,
      lastName: data.lastName,
      gender: data.gender,
      birthDate: data.birthDate,
      whatsapp: data.whatsapp,
      trainingSchedule: data.trainingSchedule,
      time50mFreeMs: data.time50mFreeMs,
      updatedAt: now,
    });
    if (typeof reg.PK === 'string' && reg.PK.startsWith('COMP#')) {
      affectedCompIds.add(reg.PK.slice('COMP#'.length));
    }
  }
  for (const compId of affectedCompIds) {
    try {
      const comp = await loadCompetition(compId);
      await applyCompetitionRules(comp);
    } catch {
      // Si la competencia fue borrada, seguimos con las demás.
    }
  }

  return readSwimmer(dni);
}

export async function readSwimmer(dni: string): Promise<SwimmerView> {
  const k = keys.swimmerProfile(dni);
  const item = await getItem(k.PK, k.SK);
  if (!item) throw notFound('No existe un nadador con ese DNI');
  return toView(item);
}

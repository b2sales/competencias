import {
  endOfDayAfterCompetition,
  isTimekeepingWindowOpen,
  type Competition,
} from '@competencias/shared';
import { type Ctx } from './context.js';
import { loadCompetition, stripKeys } from '../domain.js';
import { getItem, queryGsi1 } from '../db.js';
import { keys, gsi } from '../keys.js';
import { forbidden, ok, unauthorized } from '../http.js';
import { reorderTeam, saveLegsForTeam, timekeeperView } from './competitions.js';

/**
 * Control de acceso del profesor cronometrista:
 * - el profesor sigue activo,
 * - está asignado a la competencia,
 * - estamos dentro de la ventana (día de la competencia + día siguiente).
 */
export async function assertTeacherAccess(competitionId: string, teacherId: string): Promise<Competition> {
  const teacherKey = keys.teacher(teacherId);
  const teacher = await getItem(teacherKey.PK, teacherKey.SK);
  if (!teacher || !teacher.active) throw unauthorized('Tu acceso está desactivado');

  const competition = await loadCompetition(competitionId);
  if (!competition.timekeeperIds.includes(teacherId)) {
    throw forbidden('No estás asignado como cronometrista de esta competencia');
  }
  if (!isTimekeepingWindowOpen(competition.date, Date.now())) {
    throw forbidden('El cronometraje se habilita el día de la competencia y vence al día siguiente');
  }
  return competition;
}

/* ----------------------------- Profesor -------------------------------- */

export async function teacherListCompetitions({ teacherId }: Ctx) {
  const items = await queryGsi1(gsi.competitions);
  const now = Date.now();
  const competitions = items
    .map((item) => stripKeys<Competition>(item))
    .filter((c) => c.timekeeperIds.includes(teacherId!))
    .filter((c) => now <= endOfDayAfterCompetition(c.date))
    .map(({ timekeeperIds: _omit, ...rest }) => rest);
  return ok({ competitions });
}

export async function teacherView({ params, teacherId }: Ctx) {
  await assertTeacherAccess(params.id, teacherId!);
  return timekeeperView(params.id);
}

export async function teacherSetOrder({ params, body, teacherId }: Ctx) {
  await assertTeacherAccess(params.id, teacherId!);
  const team = await reorderTeam(params.id, params.teamId, body);
  return ok({ team });
}

export async function teacherSaveLegs({ params, body, teacherId }: Ctx) {
  await assertTeacherAccess(params.id, teacherId!);
  return saveLegsForTeam(params.id, params.teamId, body);
}

/* ---------------------------- Organizador ------------------------------- */

export function organizerView({ params }: Ctx) {
  return timekeeperView(params.id);
}

export async function organizerSetOrder({ params, body }: Ctx) {
  await loadCompetition(params.id);
  const team = await reorderTeam(params.id, params.teamId, body);
  return ok({ team });
}

export function organizerSaveLegs({ params, body }: Ctx) {
  return saveLegsForTeam(params.id, params.teamId, body);
}

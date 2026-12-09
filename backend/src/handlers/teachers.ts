import { randomUUID } from 'node:crypto';
import { teacherInputSchema, type TeacherInput } from '@competencias/shared';
import { type Ctx } from './context.js';
import { deleteItem, getItem, isConditionalCheckFailed, putItem, queryGsi1 } from '../db.js';
import { gsi, keys } from '../keys.js';
import { stripKeys } from '../domain.js';
import { conflict, notFound, ok } from '../http.js';

interface TeacherProfile extends TeacherInput {
  id: string;
  createdAt: string;
  createdBy: string;
}

export async function listTeachers() {
  const items = await queryGsi1(gsi.teachers);
  return ok({ teachers: items.map((item) => stripKeys<TeacherProfile>(item)) });
}

function profileItem(profile: TeacherProfile) {
  return {
    ...keys.teacher(profile.id),
    entityType: 'TEACHER',
    GSI1PK: gsi.teachers,
    GSI1SK: `${profile.lastName.toUpperCase()}#${profile.firstName.toUpperCase()}#${profile.id}`,
    ...profile,
  };
}

export async function createTeacher({ body, claims }: Ctx) {
  const input = teacherInputSchema.parse(body);
  const id = randomUUID();
  const profile: TeacherProfile = {
    ...input,
    id,
    createdAt: new Date().toISOString(),
    createdBy: (claims?.email as string) ?? (claims?.sub as string) ?? 'desconocido',
  };

  const lookup = keys.teacherEmailLookup(input.email);
  try {
    await putItem({ ...lookup, entityType: 'TEACHER_LOOKUP', teacherId: id }, { ifNotExists: true });
  } catch (error) {
    if (isConditionalCheckFailed(error)) throw conflict('Ya existe un profesor con ese mail');
    throw error;
  }
  await putItem(profileItem(profile));
  return ok({ teacher: profile }, 201);
}

export async function updateTeacher({ params, body }: Ctx) {
  const k = keys.teacher(params.id);
  const current = await getItem(k.PK, k.SK);
  if (!current) throw notFound('El profesor no existe');
  const input = teacherInputSchema.parse(body);

  if (input.email !== current.email) {
    const newLookup = keys.teacherEmailLookup(input.email);
    try {
      await putItem({ ...newLookup, entityType: 'TEACHER_LOOKUP', teacherId: params.id }, { ifNotExists: true });
    } catch (error) {
      if (isConditionalCheckFailed(error)) throw conflict('Ya existe un profesor con ese mail');
      throw error;
    }
    const oldLookup = keys.teacherEmailLookup(current.email as string);
    await deleteItem(oldLookup.PK, oldLookup.SK);
  }

  const profile: TeacherProfile = {
    ...input,
    id: params.id,
    createdAt: current.createdAt as string,
    createdBy: current.createdBy as string,
  };
  await putItem(profileItem(profile));
  return ok({ teacher: profile });
}

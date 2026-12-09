import { type Gender } from '@competencias/shared';
import { putItem } from './db.js';
import { keys, gsi } from './keys.js';

export interface SwimmerProfileData {
  dni: string;
  firstName: string;
  lastName: string;
  gender: Gender;
  birthDate: string;
  whatsapp: string;
  trainingSchedule: string;
  time50mFreeMs: number | null;
}

/**
 * Guarda (crea o reemplaza) el perfil global del nadador, indexado por DNI.
 * Lo usan el padrón de Nadadores y la edición de inscriptos, para que los datos
 * autocompletados en futuras inscripciones queden al día.
 */
export async function saveSwimmerProfile(data: SwimmerProfileData): Promise<void> {
  const k = keys.swimmerProfile(data.dni);
  await putItem({
    ...k,
    entityType: 'SWIMMER',
    GSI1PK: gsi.swimmers,
    GSI1SK: `${data.lastName.toUpperCase()}#${data.firstName.toUpperCase()}#${data.dni}`,
    ...data,
    updatedAt: new Date().toISOString(),
  });
}

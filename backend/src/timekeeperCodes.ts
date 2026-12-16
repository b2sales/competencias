import { generateTimekeeperCode, type Competition } from '@competencias/shared';
import { deleteItem, putItemIf, updateFields } from './db.js';
import { keys } from './keys.js';
import { conflict } from './http.js';

const MAX_ATTEMPTS = 10;

/**
 * Genera un código único para la competencia (nombre + número), lo registra para poder
 * buscarlo al ingresar y borra el código anterior, si había.
 */
export async function assignTimekeeperCode(
  competition: Pick<Competition, 'id' | 'name' | 'timekeeperCode'>,
): Promise<string> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const code = generateTimekeeperCode(competition.name);
    if (code === competition.timekeeperCode) continue;
    const lookup = keys.timekeeperCodeLookup(code);
    const created = await putItemIf(
      { ...lookup, entityType: 'TKCODE', competitionId: competition.id },
      'attribute_not_exists(PK)',
    );
    if (!created) continue; // Otra competencia ya usa ese código: prueba con otro número.

    const comp = keys.competition(competition.id);
    await updateFields(comp.PK, comp.SK, { timekeeperCode: code, updatedAt: new Date().toISOString() });
    if (competition.timekeeperCode) await removeTimekeeperCode(competition.timekeeperCode);
    return code;
  }
  throw conflict('No se pudo generar un código único. Probá de nuevo.');
}

export async function removeTimekeeperCode(code: string): Promise<void> {
  const lookup = keys.timekeeperCodeLookup(code);
  await deleteItem(lookup.PK, lookup.SK);
}

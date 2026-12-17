import { MAIN_LEG_DISTANCE, buildRankingRow, type Gender, type RankingRow } from '@competencias/shared';
import { queryGsi1 } from './db.js';
import { gsi, prefixes } from './keys.js';

/**
 * Ranking de pasadas de 50 m entre todos los nadadores del padrón.
 * Lo usan el listado del organizador y la posición (sin nombres) del panel del competidor.
 */

export interface RankingSwimmer {
  dni: string;
  firstName: string;
  lastName: string;
  gender: Gender;
  birthDate: string | null;
}

/** Une el padrón con las pasadas de 50 m de todos los resultados de posta. Función pura. */
export function buildRankingRows(
  swimmers: RankingSwimmer[],
  teamResults: Record<string, any>[],
  today: string,
): RankingRow[] {
  const timesByDni = new Map<string, number[]>();
  for (const team of teamResults) {
    for (const leg of (team.legs ?? []) as { swimmerDni: string; distanceMeters: number; timeMs: number }[]) {
      if (leg.distanceMeters !== MAIN_LEG_DISTANCE) continue;
      const list = timesByDni.get(leg.swimmerDni);
      if (list) list.push(leg.timeMs);
      else timesByDni.set(leg.swimmerDni, [leg.timeMs]);
    }
  }
  return swimmers.map((s) =>
    buildRankingRow({
      dni: s.dni,
      gender: s.gender,
      birthDate: s.birthDate || null,
      today,
      legTimes50Ms: timesByDni.get(s.dni) ?? [],
    }),
  );
}

export async function loadRankingRows(today: string): Promise<{ swimmers: RankingSwimmer[]; rows: RankingRow[] }> {
  const [swimmerItems, teamResults] = await Promise.all([
    queryGsi1(gsi.swimmers),
    queryGsi1(gsi.teamResults, prefixes.result),
  ]);
  const swimmers: RankingSwimmer[] = swimmerItems.map((item) => ({
    dni: item.dni as string,
    firstName: item.firstName as string,
    lastName: item.lastName as string,
    gender: item.gender as Gender,
    birthDate: (item.birthDate as string | undefined) || null,
  }));
  return { swimmers, rows: buildRankingRows(swimmers, teamResults, today) };
}

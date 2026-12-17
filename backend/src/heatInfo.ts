import { findHeatOfTeam, type Heat } from '@competencias/shared';

/**
 * Dónde corre un equipo y si su serie ya largó. Lo usan el celular del cronometrista y la pantalla del
 * organizador para esperar la largada y derivar el reloj de `startedAt` (hora del servidor).
 */
export function describeTeamHeat(competitionType: string, heats: Heat[], teamId: string, serverNow: number) {
  if (competitionType !== 'POSTA_AMERICANA') return { scheduled: false, heat: null, serverNow };
  const heat = findHeatOfTeam(heats, teamId);
  if (!heat) return { scheduled: false, heat: null, serverNow };
  const entry = heat.lanes.find((l) => l.teamId === teamId);
  return {
    scheduled: true,
    heat: {
      id: heat.id,
      order: heat.order,
      name: heat.name ?? null,
      startTime: heat.startTime,
      status: heat.status,
      startedAt: heat.startedAt,
      lane: entry?.lane ?? null,
    },
    serverNow,
  };
}

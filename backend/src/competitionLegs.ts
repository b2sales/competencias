import {
  buildCompetitionLegsView,
  type Competition,
  type CompetitionLegInput,
  type CompetitionLegsView,
  type Leg,
  type Team,
} from '@competencias/shared';
import { loadResultItems, loadTeams } from './domain.js';

function memberName(teams: Team[], dni: string): string {
  for (const team of teams) {
    const member = team.members.find((m) => m.dni === dni);
    if (member) return `${member.firstName} ${member.lastName}`;
  }
  return 'Nadador';
}

/** Pasadas, promedios y ranking de una competencia. `viewerDni` marca las filas propias. */
export async function loadCompetitionLegs(
  competition: Competition,
  distanceMeters: number | null,
  viewerDni: string | null,
): Promise<CompetitionLegsView> {
  const [teams, results] = await Promise.all([loadTeams(competition.id), loadResultItems(competition.id)]);
  const teamName = new Map(teams.map((t) => [t.id, t.name]));
  const legs: CompetitionLegInput[] = [];
  for (const item of results) {
    if (item.kind !== 'TEAM') continue;
    const name = teamName.get(item.teamId as string) ?? 'Equipo';
    for (const leg of (item.legs ?? []) as Leg[]) {
      legs.push({
        teamName: name,
        swimmerName: memberName(teams, leg.swimmerDni),
        swimmerDni: leg.swimmerDni,
        legNumber: leg.legNumber,
        distanceMeters: leg.distanceMeters,
        timeMs: leg.timeMs,
      });
    }
  }
  return buildCompetitionLegsView({
    competitionId: competition.id,
    competitionName: competition.name,
    competitionDate: competition.date,
    legs,
    distanceMeters,
    viewerDni,
  });
}

export function parseDistanceQuery(raw: string | undefined): number | null {
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

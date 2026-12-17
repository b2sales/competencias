import { describe, expect, it } from 'vitest';
import { canTimekeep, initialApprovalStatus } from '../timekeeperApproval.js';
import { describeTeamHeat } from '../heatInfo.js';
import { competitionInputSchema } from '@competencias/shared';

describe('competencia externa', () => {
  it('quien entra con el código queda aprobado; en una competencia común queda pendiente', () => {
    expect(canTimekeep(initialApprovalStatus({ external: true }))).toBe(true);
    expect(canTimekeep(initialApprovalStatus({ external: false }))).toBe(false);
    expect(canTimekeep(initialApprovalStatus({}))).toBe(false);
    expect(canTimekeep(initialApprovalStatus(null))).toBe(false);
  });

  it('sin series cargadas el equipo corre en modo manual', () => {
    expect(describeTeamHeat('POSTA_AMERICANA', [], 't1', 10)).toMatchObject({ scheduled: false, heat: null });
  });

  it('una externa tiene que ser posta americana', () => {
    const base = { name: 'Posta River', date: '2026-12-17', registrationDeadline: '2026-12-17' };
    expect(competitionInputSchema.safeParse({ ...base, type: 'POSTA_AMERICANA', external: true }).success).toBe(true);
    expect(
      competitionInputSchema.safeParse({
        ...base,
        type: 'INDIVIDUAL_Y_POSTAS',
        external: true,
        events: [{ id: 'e', name: '50 libre', kind: 'INDIVIDUAL', distanceMeters: 50 }],
      }).success,
    ).toBe(false);
  });
});

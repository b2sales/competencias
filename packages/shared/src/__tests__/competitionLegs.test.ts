import { describe, expect, it } from 'vitest';
import { buildCompetitionLegsView, rankByTime } from '../competitionLegs.js';
import { canDeleteMedia, mediaUploadError } from '../media.js';

const leg = (dni: string, name: string, timeMs: number, distanceMeters = 50, legNumber = 1, teamName = 'A') => ({
  teamName,
  swimmerName: name,
  swimmerDni: dni,
  legNumber,
  distanceMeters,
  timeMs,
});

describe('ranking por tiempo', () => {
  it('el empate comparte puesto y el siguiente salta', () => {
    expect(rankByTime([30_000, 28_000, 30_000, 32_000])).toEqual([2, 1, 2, 4]);
  });
});

describe('pasadas de una competencia', () => {
  const legs = [
    leg('1', 'Ana', 30_000, 50, 1),
    leg('1', 'Ana', 32_000, 50, 3),
    leg('2', 'Beto', 29_000, 50, 2),
    leg('3', 'Cata', 16_000, 25, 4),
    leg('2', 'Beto', 0, 50, 5),
  ];

  it('usa 50 m por defecto y no mezcla el 25 m', () => {
    const view = buildCompetitionLegsView({
      competitionId: 'c',
      competitionName: 'River',
      competitionDate: '2026-12-20',
      legs,
      distanceMeters: null,
      viewerDni: '1',
    });
    expect(view.defaultDistance).toBe(50);
    expect(view.distances).toEqual([50, 25]);
    expect(view.legs.every((l) => l.distanceMeters === 50)).toBe(true);
    expect(view.legs.some((l) => l.timeMs === 16_000)).toBe(false);
    expect(view.legs.find((l) => l.swimmerName === 'Ana')?.mine).toBe(true);
    expect(view.summaries.map((s) => [s.swimmerName, s.averageMs, s.rankByAverage])).toEqual([
      ['Beto', 29_000, 1],
      ['Ana', 31_000, 2],
    ]);
    expect(JSON.stringify(view)).not.toContain('swimmerDni');
    expect(view.legs.every((l) => !('swimmerDni' in l))).toBe(true);
  });

  it('al pedir 25 m solo muestra esa distancia', () => {
    const view = buildCompetitionLegsView({
      competitionId: 'c',
      competitionName: 'River',
      competitionDate: '2026-12-20',
      legs,
      distanceMeters: 25,
      viewerDni: null,
    });
    expect(view.defaultDistance).toBe(25);
    expect(view.legs).toHaveLength(1);
    expect(view.summaries[0].bestMs).toBe(16_000);
  });
});

describe('galería', () => {
  it('rechaza tipo, tamaño y cupo', () => {
    expect(mediaUploadError('application/pdf', 1000, 0)).toMatch(/fotos/);
    expect(mediaUploadError('image/jpeg', 21 * 1024 * 1024, 0)).toMatch(/20 MB/);
    expect(mediaUploadError('video/mp4', 201 * 1024 * 1024, 0)).toMatch(/200 MB/);
    expect(mediaUploadError('image/png', 1000, 100)).toMatch(/100/);
    expect(mediaUploadError('image/webp', 1000, 3)).toBeNull();
  });

  it('el competidor solo borra lo suyo', () => {
    expect(canDeleteMedia({ organizer: true, uploaderSub: 'a', actorSub: 'b' })).toBe(true);
    expect(canDeleteMedia({ organizer: false, uploaderSub: 'a', actorSub: 'a' })).toBe(true);
    expect(canDeleteMedia({ organizer: false, uploaderSub: 'a', actorSub: 'b' })).toBe(false);
  });
});

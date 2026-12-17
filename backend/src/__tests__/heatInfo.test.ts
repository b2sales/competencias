import { describe, expect, it } from 'vitest';
import type { Heat } from '@competencias/shared';
import { describeTeamHeat } from '../heatInfo.js';

const heat = (over: Partial<Heat> = {}): Heat => ({
  id: 'h1',
  order: 1,
  startTime: '10:00',
  lanes: [{ teamId: 't1', lane: 3 }],
  status: 'PENDING',
  startedAt: null,
  endedAt: null,
  ...over,
});

describe('describeTeamHeat', () => {
  it('serie pendiente: programada, sin largada', () => {
    const info = describeTeamHeat('POSTA_AMERICANA', [heat()], 't1', 5);
    expect(info.scheduled).toBe(true);
    expect(info.heat).toMatchObject({ status: 'PENDING', startedAt: null, lane: 3 });
  });

  it('serie en marcha: trae startedAt', () => {
    const info = describeTeamHeat('POSTA_AMERICANA', [heat({ status: 'RUNNING', startedAt: 1000 })], 't1', 5);
    expect(info.heat).toMatchObject({ status: 'RUNNING', startedAt: 1000 });
  });

  it('equipo sin serie o competencia que no es posta: no programado', () => {
    expect(describeTeamHeat('POSTA_AMERICANA', [heat()], 'otro', 5).scheduled).toBe(false);
    expect(describeTeamHeat('INDIVIDUAL', [heat()], 't1', 5).scheduled).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { roundPhase, teamRoundState, teamsToStart, type TeamRoundState } from '../index.js';

const states = (s: Record<string, TeamRoundState | undefined>) => s;

describe('fases de la ronda', () => {
  it('sin confirmar o sin equipos se está eligiendo', () => {
    expect(roundPhase({ confirmed: false, teamIds: ['a'], states: {} })).toBe('choosing');
    expect(roundPhase({ confirmed: true, teamIds: [], states: {} })).toBe('choosing');
  });

  it('espera a que todas las tarjetas informen su estado', () => {
    expect(roundPhase({ confirmed: true, teamIds: ['a', 'b'], states: states({ a: 'idle' }) })).toBe('loading');
  });

  it('listos para largar, en carrera y terminada', () => {
    const ids = ['a', 'b'];
    expect(roundPhase({ confirmed: true, teamIds: ids, states: states({ a: 'idle', b: 'idle' }) })).toBe('ready');
    expect(roundPhase({ confirmed: true, teamIds: ids, states: states({ a: 'running', b: 'idle' }) })).toBe('running');
    expect(roundPhase({ confirmed: true, teamIds: ids, states: states({ a: 'closed', b: 'running' }) })).toBe('running');
    expect(roundPhase({ confirmed: true, teamIds: ids, states: states({ a: 'closed', b: 'closed' }) })).toBe('finished');
  });

  it('los equipos en solo lectura no cuentan para cerrar la ronda', () => {
    const ids = ['a', 'b'];
    expect(roundPhase({ confirmed: true, teamIds: ids, states: states({ a: 'closed', b: 'readonly' }) })).toBe('finished');
    expect(roundPhase({ confirmed: true, teamIds: ids, states: states({ a: 'readonly', b: 'readonly' }) })).toBe('ready');
  });

  it('la largada grupal solo arranca los equipos que todavía no largaron', () => {
    const s = states({ a: 'idle', b: 'running', c: 'closed', d: 'readonly', e: 'idle' });
    expect(teamsToStart(['a', 'b', 'c', 'd', 'e'], s)).toEqual(['a', 'e']);
  });

  it('estado de un equipo según su cronómetro', () => {
    expect(teamRoundState({ closed: false, started: false })).toBe('idle');
    expect(teamRoundState({ closed: false, started: true })).toBe('running');
    expect(teamRoundState({ closed: true, started: true })).toBe('closed');
  });
});

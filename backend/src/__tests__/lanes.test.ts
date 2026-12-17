import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../timekeeperApproval.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../timekeeperApproval.js')>();
  return { ...original, loadAssignments: vi.fn() };
});

import { claimTeam } from '../locks.js';
import { blockingAssignee, loadAssignments, planAssignment, type Assignee } from '../timekeeperApproval.js';

const ana: Assignee = { sessionId: 'ana', firstName: 'Ana', lastName: 'Pérez' };
const luis: Assignee = { sessionId: 'luis', firstName: 'Luis', lastName: 'Gómez' };

describe('equipo asignado a otra persona', () => {
  it('bloquea a quien no es el asignado', () => {
    const map = new Map([['t1', ana]]);
    expect(blockingAssignee(map, 't1', 'luis')).toEqual(ana);
  });

  it('no bloquea al asignado ni a los equipos sin asignar', () => {
    const map = new Map([['t1', ana]]);
    expect(blockingAssignee(map, 't1', 'ana')).toBeNull();
    expect(blockingAssignee(map, 't2', 'luis')).toBeNull();
  });
});

describe('asignar carriles', () => {
  const valid = new Set(['t1', 't2', 't3', 't4']);

  it('guarda la lista, sin repetidos ni equipos que ya no existen', () => {
    const changes = planAssignment(new Map(), 'ana', ['t1', 't2', 't2', 'zzz'], valid);
    expect(changes.get('ana')).toEqual(['t1', 't2']);
    expect(changes.size).toBe(1);
  });

  it('se los quita a quien los tenía', () => {
    const current = new Map([
      ['ana', ['t1', 't2']],
      ['luis', ['t3']],
    ]);
    const changes = planAssignment(current, 'luis', ['t2', 't3'], valid);
    expect(changes.get('ana')).toEqual(['t1']);
    expect(changes.get('luis')).toEqual(['t2', 't3']);
  });

  it('no toca a nadie si no cambia nada', () => {
    const current = new Map([['ana', ['t1', 't2']]]);
    expect(planAssignment(current, 'ana', ['t1', 't2'], valid).size).toBe(0);
  });

  it('dejar la lista vacía libera los equipos', () => {
    const current = new Map([['ana', ['t1']]]);
    expect(planAssignment(current, 'ana', [], valid).get('ana')).toEqual([]);
  });
});

describe('reservar un equipo asignado', () => {
  beforeEach(() => {
    vi.mocked(loadAssignments).mockResolvedValue(new Map([['t1', ana]]));
  });

  it('otro cronometrista queda en solo lectura con el nombre del asignado', async () => {
    const result = await claimTeam('c1', 't1', { sessionId: 'luis', firstName: 'Luis', lastName: 'Gómez', competitionId: 'c1' });
    expect(result.mode).toBe('readonly');
    if (result.mode === 'readonly') expect(result.holder).toEqual({ firstName: 'Ana', lastName: 'Pérez' });
    // Aunque pida el control a la fuerza, el equipo es de otra persona.
    const forced = await claimTeam('c1', 't1', { sessionId: 'luis', firstName: 'Luis', lastName: 'Gómez', competitionId: 'c1' }, { force: true });
    expect(forced.mode).toBe('readonly');
    expect(luis.sessionId).toBe('luis');
  });
});

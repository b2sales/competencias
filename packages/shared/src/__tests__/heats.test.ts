import { describe, expect, it } from 'vitest';
import {
  addMinutesToTime,
  assignLane,
  buildAutoSchedule,
  clampLaneCount,
  drawLanes,
  findHeatOfTeam,
  firstFreeLane,
  isValidStartTime,
  legStartFromHeat,
  scheduledClock,
  shiftLane,
  shuffle,
  sortByLane,
  validateHeatLanes,
  validateSchedule,
  type HeatLane,
} from '../index.js';

const lanes = (...entries: [string, number | null][]): HeatLane[] =>
  entries.map(([teamId, lane]) => ({ teamId, lane }));

/** Generador determinista: devuelve los valores dados en ciclo. */
const fixedRandom = (...values: number[]) => {
  let i = 0;
  return () => values[i++ % values.length];
};

describe('reloj de una serie programada', () => {
  it('la pasada siguiente arranca en la largada más la suma de los tiempos cargados', () => {
    expect(legStartFromHeat(1_000, [])).toBe(1_000);
    expect(legStartFromHeat(1_000, [{ timeMs: 60_000 }, { timeMs: 45_500 }])).toBe(106_500);
  });

  it('deriva postaStartedAt y legStartedAt de la largada', () => {
    const clock = scheduledClock({
      heatStartedAt: 10_000,
      legs: [{ timeMs: 30_000 }],
      now: 50_000,
      durationMs: 3_600_000,
      closed: false,
    });
    expect(clock).toEqual({ postaStartedAt: 10_000, legStartedAt: 40_000, timeUp: false });
  });

  it('no hay pasada en curso cuando se cumplió el tiempo o la posta está cerrada', () => {
    const base = { heatStartedAt: 0, legs: [], durationMs: 1_000 };
    expect(scheduledClock({ ...base, now: 1_000, closed: false })).toMatchObject({ legStartedAt: null, timeUp: true });
    expect(scheduledClock({ ...base, now: 500, closed: true })).toMatchObject({ legStartedAt: null, timeUp: false });
  });

  it('deshacer una pasada la suma a la que está en curso (recalcula legStartedAt)', () => {
    const legs = [{ timeMs: 30_000 }, { timeMs: 20_000 }];
    const before = scheduledClock({ heatStartedAt: 0, legs, now: 60_000, durationMs: 1e9, closed: false });
    const after = scheduledClock({ heatStartedAt: 0, legs: legs.slice(0, -1), now: 60_000, durationMs: 1e9, closed: false });
    expect(before.legStartedAt).toBe(50_000);
    expect(after.legStartedAt).toBe(30_000);
  });
});

describe('horarios', () => {
  it('valida HH:MM', () => {
    expect(isValidStartTime('09:05')).toBe(true);
    expect(isValidStartTime('24:00')).toBe(false);
    expect(isValidStartTime('9:5')).toBe(false);
    expect(isValidStartTime(null)).toBe(false);
  });

  it('suma minutos y da la vuelta a las 24 h', () => {
    expect(addMinutesToTime('10:00', 15)).toBe('10:15');
    expect(addMinutesToTime('09:50', 20)).toBe('10:10');
    expect(addMinutesToTime('23:50', 20)).toBe('00:10');
    expect(addMinutesToTime('00:10', -20)).toBe('23:50');
  });
});

describe('carriles', () => {
  it('acota la cantidad de carriles', () => {
    expect(clampLaneCount(undefined)).toBe(5);
    expect(clampLaneCount(0)).toBe(5);
    expect(clampLaneCount(3.4)).toBe(3);
    expect(clampLaneCount(99)).toBe(12);
  });

  it('detecta carriles repetidos, inexistentes y equipos de más', () => {
    expect(validateHeatLanes(lanes(['a', 1], ['b', 2]), 5)).toBeNull();
    expect(validateHeatLanes(lanes(['a', 1], ['b', 1]), 5)).toMatch(/repetido/);
    expect(validateHeatLanes(lanes(['a', 6]), 5)).toMatch(/no existe/);
    expect(validateHeatLanes(lanes(['a', null], ['b', null], ['c', null]), 2)).toMatch(/solo 2 carriles/);
    expect(validateHeatLanes(lanes(['a', null], ['a', 2]), 5)).toMatch(/repetido/);
  });

  it('permite varios equipos sin carril', () => {
    expect(validateHeatLanes(lanes(['a', null], ['b', null]), 5)).toBeNull();
  });

  it('assignLane mueve a un carril libre', () => {
    expect(assignLane(lanes(['a', 1], ['b', 2]), 'a', 4, 5)).toEqual(lanes(['a', 4], ['b', 2]));
  });

  it('assignLane intercambia con quien ocupa el carril', () => {
    expect(assignLane(lanes(['a', 1], ['b', 2]), 'a', 2, 5)).toEqual(lanes(['a', 2], ['b', 1]));
  });

  it('assignLane: el desplazado queda sin carril si el equipo venía sin carril', () => {
    expect(assignLane(lanes(['a', null], ['b', 2]), 'a', 2, 5)).toEqual(lanes(['a', 2], ['b', null]));
  });

  it('assignLane con null deja al equipo sin carril y rechaza carriles inválidos', () => {
    expect(assignLane(lanes(['a', 1]), 'a', null, 5)).toEqual(lanes(['a', null]));
    const original = lanes(['a', 1]);
    expect(assignLane(original, 'a', 9, 5)).toBe(original);
    expect(assignLane(original, 'x', 2, 5)).toBe(original);
  });

  it('shiftLane corre un carril e intercambia; no se sale del rango', () => {
    expect(shiftLane(lanes(['a', 1], ['b', 2]), 'a', 1, 5)).toEqual(lanes(['a', 2], ['b', 1]));
    const top = lanes(['a', 1]);
    expect(shiftLane(top, 'a', -1, 5)).toBe(top);
    const bottom = lanes(['a', 5]);
    expect(shiftLane(bottom, 'a', 1, 5)).toBe(bottom);
  });

  it('firstFreeLane y sortByLane', () => {
    expect(firstFreeLane(lanes(['a', 1], ['b', 2], ['c', null]), 5)).toBe(3);
    expect(firstFreeLane(lanes(['a', 1], ['b', 2]), 2)).toBeNull();
    expect(sortByLane(lanes(['c', null], ['b', 3], ['a', 1])).map((e) => e.teamId)).toEqual(['a', 'b', 'c']);
  });
});

describe('sorteo de carriles', () => {
  it('shuffle conserva los elementos y no muta la entrada', () => {
    const input = [1, 2, 3, 4, 5];
    const out = shuffle(input, fixedRandom(0.1, 0.9, 0.5));
    expect([...out].sort()).toEqual([1, 2, 3, 4, 5]);
    expect(input).toEqual([1, 2, 3, 4, 5]);
  });

  it('shuffle es determinista con el mismo generador', () => {
    const a = shuffle([1, 2, 3, 4], fixedRandom(0.2, 0.7, 0.4));
    const b = shuffle([1, 2, 3, 4], fixedRandom(0.2, 0.7, 0.4));
    expect(a).toEqual(b);
  });

  it('asigna carriles distintos y dentro del rango a todos los equipos', () => {
    const drawn = drawLanes(lanes(['a', null], ['b', null], ['c', null]), 5, fixedRandom(0.3, 0.8, 0.1, 0.6));
    const used = drawn.map((e) => e.lane as number);
    expect(new Set(used).size).toBe(3);
    expect(used.every((n) => n >= 1 && n <= 5)).toBe(true);
    expect(drawn.map((e) => e.teamId)).toEqual(['a', 'b', 'c']);
  });

  it('con onlyUnassigned respeta los carriles ya fijados', () => {
    const drawn = drawLanes(lanes(['a', 3], ['b', null], ['c', null]), 4, fixedRandom(0.5, 0.2, 0.9), {
      onlyUnassigned: true,
    });
    expect(drawn[0]).toEqual({ teamId: 'a', lane: 3 });
    const rest = drawn.slice(1).map((e) => e.lane as number);
    expect(new Set(rest).size).toBe(2);
    expect(rest.every((n) => [1, 2, 4].includes(n))).toBe(true);
  });

  it('sin lugar suficiente deja la serie como estaba', () => {
    const original = lanes(['a', 1], ['b', 2]);
    expect(drawLanes(original, 2, fixedRandom(0.5), { onlyUnassigned: true })).toBe(original);
  });
});

describe('armado automático', () => {
  it('reparte en series del tamaño de los carriles con horarios escalonados', () => {
    const heats = buildAutoSchedule({
      teamIds: ['a', 'b', 'c', 'd', 'e'],
      laneCount: 2,
      firstStartTime: '10:00',
      gapMinutes: 30,
      assignLanes: true,
    });
    expect(heats).toHaveLength(3);
    expect(heats.map((h) => h.startTime)).toEqual(['10:00', '10:30', '11:00']);
    expect(heats[0].lanes).toEqual(lanes(['a', 1], ['b', 2]));
    expect(heats[2].lanes).toEqual(lanes(['e', 1]));
  });

  it('puede dejar los carriles sin asignar y no tener horario', () => {
    const heats = buildAutoSchedule({
      teamIds: ['a', 'b'],
      laneCount: 5,
      firstStartTime: null,
      gapMinutes: 30,
      assignLanes: false,
    });
    expect(heats).toEqual([{ startTime: null, lanes: lanes(['a', null], ['b', null]) }]);
  });

  it('sin equipos no genera series', () => {
    expect(
      buildAutoSchedule({ teamIds: [], laneCount: 5, firstStartTime: '10:00', gapMinutes: 30, assignLanes: true }),
    ).toEqual([]);
  });
});

describe('validación del cronograma', () => {
  const existing = new Set(['a', 'b', 'c']);

  it('acepta un cronograma correcto', () => {
    expect(validateSchedule({ laneCount: 5, heats: [{ lanes: lanes(['a', 1]) }, { lanes: lanes(['b', null]) }] }, existing)).toBeNull();
  });

  it('rechaza cantidad de carriles inválida', () => {
    expect(validateSchedule({ laneCount: 0, heats: [] }, existing)).toMatch(/carriles/);
    expect(validateSchedule({ laneCount: 13, heats: [] }, existing)).toMatch(/carriles/);
  });

  it('rechaza equipos inexistentes, repetidos entre series o ya largados', () => {
    expect(validateSchedule({ laneCount: 5, heats: [{ lanes: lanes(['z', 1]) }] }, existing)).toMatch(/ya no existe/);
    expect(
      validateSchedule({ laneCount: 5, heats: [{ lanes: lanes(['a', 1]) }, { lanes: lanes(['a', 2]) }] }, existing),
    ).toMatch(/más de una serie/);
    expect(
      validateSchedule({ laneCount: 5, heats: [{ lanes: lanes(['a', 1]) }] }, existing, new Set(['a'])),
    ).toMatch(/ya largó/);
  });

  it('propaga errores de carriles de cada serie', () => {
    expect(validateSchedule({ laneCount: 3, heats: [{ lanes: lanes(['a', 4]) }] }, existing)).toMatch(/no existe/);
  });
});

describe('findHeatOfTeam', () => {
  it('encuentra la serie del equipo o null', () => {
    const heats = [{ lanes: lanes(['a', 1]) }, { lanes: lanes(['b', 1]) }];
    expect(findHeatOfTeam(heats, 'b')).toBe(heats[1]);
    expect(findHeatOfTeam(heats, 'x')).toBeNull();
  });
});

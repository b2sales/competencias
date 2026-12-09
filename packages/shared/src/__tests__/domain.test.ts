import { describe, expect, it } from 'vitest';
import {
  categoryKey,
  computeAge,
  endOfDayAfterCompetition,
  findAgeCategory,
  findTeamAgeCategory,
  formatStopwatch,
  formatSwimTime,
  individualGenderKey,
  isTimekeepingWindowOpen,
  legDistanceFor,
  legTimeSummary,
  parseSwimTime,
  rankResults,
  registrationInputSchema,
  roundForLeg,
  competitionInputSchema,
  swimmerForLeg,
  teamGenderCategory,
  totalDistance,
} from '../index.js';

describe('parseSwimTime / formatSwimTime', () => {
  it('parsea segundos con centésimas y minutos', () => {
    expect(parseSwimTime('28.45')).toBe(28450);
    expect(parseSwimTime('1:05.20')).toBe(65200);
    expect(parseSwimTime('1:05,2')).toBe(65200);
    expect(parseSwimTime('0.5')).toBe(500);
  });

  it('rechaza valores inválidos', () => {
    expect(parseSwimTime('')).toBeNull();
    expect(parseSwimTime('abc')).toBeNull();
    expect(parseSwimTime('1:75.00')).toBeNull();
    expect(parseSwimTime(null)).toBeNull();
  });

  it('formatea tiempos de natación', () => {
    expect(formatSwimTime(28450)).toBe('28.45');
    expect(formatSwimTime(65200)).toBe('1:05.20');
    expect(formatSwimTime(null)).toBe('—');
  });

  it('formatea el cronómetro en vivo', () => {
    expect(formatStopwatch(0)).toBe('00:00.00');
    expect(formatStopwatch(65_230)).toBe('01:05.23');
    expect(formatStopwatch(3_600_000 + 5_000)).toBe('1:00:05.00');
  });
});

describe('computeAge', () => {
  it('usa el año calendario de la competencia', () => {
    expect(computeAge('1990-12-31', '2026-06-01', 'COMPETITION_YEAR')).toBe(36);
  });

  it('usa la edad cumplida a la fecha exacta', () => {
    expect(computeAge('1990-06-15', '2026-06-14', 'EXACT_DATE')).toBe(35);
    expect(computeAge('1990-06-15', '2026-06-15', 'EXACT_DATE')).toBe(36);
  });
});

describe('categorías', () => {
  const individual = [
    { id: 'A', name: 'A 25-29', minAge: 25, maxAge: 29 },
    { id: 'B', name: 'B 30-34', minAge: 30, maxAge: 34 },
  ];

  it('encuentra la categoría individual por edad', () => {
    expect(findAgeCategory(27, individual)?.id).toBe('A');
    expect(findAgeCategory(34, individual)?.id).toBe('B');
    expect(findAgeCategory(18, individual)).toBeNull();
  });

  const team = [
    { id: 'T1', name: 'Hasta 120', minSumAge: 0, maxSumAge: 120 },
    { id: 'T2', name: '121-160', minSumAge: 121, maxSumAge: 160 },
  ];

  it('encuentra la categoría de posta por sumatoria de edades', () => {
    expect(findTeamAgeCategory(120, team)?.id).toBe('T1');
    expect(findTeamAgeCategory(121, team)?.id).toBe('T2');
    expect(findTeamAgeCategory(200, team)).toBeNull();
  });

  it('infiere la rama por sexo del equipo', () => {
    expect(teamGenderCategory(['M', 'M'], 'SPLIT')).toBe('MASCULINA');
    expect(teamGenderCategory(['F', 'F', 'F'], 'SPLIT')).toBe('FEMENINA');
    expect(teamGenderCategory(['M', 'F', 'M'], 'SPLIT')).toBe('MIXTA');
    expect(teamGenderCategory(['M', 'F'], 'NONE')).toBe('UNICA');
  });

  it('arma claves de agrupación para rankings', () => {
    expect(individualGenderKey('F', true)).toBe('FEMENINO');
    expect(individualGenderKey('M', false)).toBe('UNICA');
    expect(categoryKey('A', 'FEMENINO')).toBe('A|FEMENINO');
    expect(categoryKey(null, 'UNICA')).toBe('SIN_CATEGORIA|UNICA');
  });
});

describe('postas americanas', () => {
  const order = ['10000001', '10000002', '10000003', '10000004', '10000005'];

  it('rota la salida: 1, 2, 3, 4, 5 y de nuevo 1', () => {
    const sequence = [1, 2, 3, 4, 5, 6, 7].map((n) => swimmerForLeg(order, n));
    expect(sequence).toEqual([
      '10000001',
      '10000002',
      '10000003',
      '10000004',
      '10000005',
      '10000001',
      '10000002',
    ]);
  });

  it('calcula la ronda de cada pasada', () => {
    expect(roundForLeg(1, 5)).toBe(1);
    expect(roundForLeg(5, 5)).toBe(1);
    expect(roundForLeg(6, 5)).toBe(2);
  });

  it('permite distancias personalizadas por integrante', () => {
    expect(legDistanceFor({ legMeters: 100 }, 50)).toBe(100);
    expect(legDistanceFor({ legMeters: 50 }, 100)).toBe(50);
  });

  it('suma metros totales incluyendo parciales finales', () => {
    expect(totalDistance([{ distanceMeters: 100 }, { distanceMeters: 50 }], 25)).toBe(175);
  });

  it('resume mejor, peor y promedio por pasada', () => {
    expect(legTimeSummary([30000, 32000, 31000])).toEqual({
      best: 30000,
      worst: 32000,
      average: 31000,
    });
    expect(legTimeSummary([])).toBeNull();
  });
});

describe('rankResults', () => {
  it('ordena por tiempo y separa por categoría, excluyendo DSQ', () => {
    const result = rankResults([
      { id: 'a', categoryKey: 'A|F', status: 'OK', rank: [30000] },
      { id: 'b', categoryKey: 'A|F', status: 'OK', rank: [29000] },
      { id: 'c', categoryKey: 'B|M', status: 'OK', rank: [28000] },
      { id: 'd', categoryKey: 'A|F', status: 'DSQ', rank: [20000] },
    ]);
    expect(result.c.overallPosition).toBe(1);
    expect(result.b.overallPosition).toBe(2);
    expect(result.a.overallPosition).toBe(3);
    expect(result.b.positionInCategory).toBe(1);
    expect(result.a.positionInCategory).toBe(2);
    expect(result.d.overallPosition).toBeNull();
  });

  it('en postas gana quien más metros nada, desempatando por tiempo', () => {
    const result = rankResults([
      { id: 'x', categoryKey: 'k', status: 'OK', rank: [-700, 1_800_000] },
      { id: 'y', categoryKey: 'k', status: 'OK', rank: [-750, 1_900_000] },
      { id: 'z', categoryKey: 'k', status: 'OK', rank: [-700, 1_700_000] },
    ]);
    expect(result.y.overallPosition).toBe(1);
    expect(result.z.overallPosition).toBe(2);
    expect(result.x.overallPosition).toBe(3);
  });
});

describe('ventanas horarias', () => {
  it('el cronometraje abre el día de la competencia y cierra al final del día siguiente', () => {
    const competitionDate = '2026-12-20';
    const dayStart = Date.parse('2026-12-20T00:00:00-03:00');
    expect(isTimekeepingWindowOpen(competitionDate, dayStart - 1)).toBe(false);
    expect(isTimekeepingWindowOpen(competitionDate, dayStart)).toBe(true);
    expect(isTimekeepingWindowOpen(competitionDate, endOfDayAfterCompetition(competitionDate))).toBe(true);
    expect(isTimekeepingWindowOpen(competitionDate, endOfDayAfterCompetition(competitionDate) + 1)).toBe(false);
  });
});

describe('schemas', () => {
  it('normaliza el DNI con puntos', () => {
    const parsed = registrationInputSchema.parse({
      dni: '35.123.456',
      firstName: 'Juan',
      lastName: 'Pérez',
      gender: 'M',
      birthDate: '1990-05-10',
      trainingSchedule: 'Lun y mie 19hs',
      time50mFreeTime: '28.45',
      selectedEventIds: [],
    });
    expect(parsed.dni).toBe('35123456');
  });

  it('rechaza un tiempo de 50m libre inválido', () => {
    expect(() =>
      registrationInputSchema.parse({
        dni: '35123456',
        firstName: 'Juan',
        lastName: 'Pérez',
        gender: 'M',
        birthDate: '1990-05-10',
        time50mFreeTime: 'rapido',
      }),
    ).toThrow();
  });

  it('exige pruebas en competencias de individuales y postas', () => {
    const base = {
      name: 'Torneo de prueba',
      type: 'INDIVIDUAL_Y_POSTAS',
      date: '2026-12-20',
      registrationDeadline: '2026-12-18',
    };
    expect(competitionInputSchema.safeParse(base).success).toBe(false);
    expect(
      competitionInputSchema.safeParse({
        ...base,
        events: [{ id: 'ind50', name: '50 libre', kind: 'INDIVIDUAL', distanceMeters: 50 }],
      }).success,
    ).toBe(true);
  });

  it('detecta categorías de edad superpuestas', () => {
    const result = competitionInputSchema.safeParse({
      name: 'Torneo de prueba',
      type: 'POSTA_AMERICANA',
      date: '2026-12-20',
      registrationDeadline: '2026-12-18',
      individualAgeCategories: [
        { id: 'a', name: 'A', minAge: 25, maxAge: 30 },
        { id: 'b', name: 'B', minAge: 30, maxAge: 34 },
      ],
    });
    expect(result.success).toBe(false);
  });
});

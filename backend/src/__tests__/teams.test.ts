import { describe, expect, it } from 'vitest';
import type { Competition, Registration } from '@competencias/shared';
import { buildTeamRecord, deriveTeam, dnisTakenByOtherTeams } from '../domain.js';

const competition: Competition = {
  id: 'c1',
  name: 'Posta de prueba',
  type: 'POSTA_AMERICANA',
  status: 'OPEN',
  date: '2026-12-20',
  registrationDeadline: '2026-12-18',
  location: 'Piletas Pacífico',
  description: '',
  posterHtml: '',
  ageCalculationMode: 'COMPETITION_YEAR',
  individualSplitByGender: true,
  individualAgeCategories: [],
  teamGenderMode: 'SPLIT',
  teamSize: 5,
  teamAgeCategories: [
    { id: 'T1', name: 'Hasta 120', minSumAge: 0, maxSumAge: 120 },
    { id: 'T2', name: '121-160', minSumAge: 121, maxSumAge: 160 },
    { id: 'T3', name: '161-200', minSumAge: 161, maxSumAge: 200 },
  ],
  postaDurationMinutes: 30,
  postaDefaultLegMeters: 50,
  events: [],
  timekeeperIds: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

function swimmer(dni: string, gender: 'M' | 'F', birthYear: number): Registration {
  return {
    dni,
    firstName: `Nadador${dni.slice(-2)}`,
    lastName: 'Prueba',
    gender,
    birthDate: `${birthYear}-05-10`,
    computedAge: 0,
    individualCategoryId: null,
    individualCategoryName: null,
    trainingSchedule: '',
    time50mFreeMs: 30_000,
    selectedEventIds: [],
    registeredAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

// Año de la competencia 2026: edades = 2026 - año de nacimiento.
const pool = new Map<string, Registration>([
  ['10000001', swimmer('10000001', 'M', 1990)], // 36
  ['10000002', swimmer('10000002', 'M', 1985)], // 41
  ['10000003', swimmer('10000003', 'M', 1980)], // 46
  ['10000004', swimmer('10000004', 'M', 1995)], // 31
  ['10000005', swimmer('10000005', 'M', 1992)], // 34  -> suma 188
  ['20000001', swimmer('20000001', 'F', 1960)], // 66
  ['20000002', swimmer('20000002', 'F', 2000)], // 26
]);

describe('armado de postas americanas', () => {
  it('suma edades, asigna categoría de posta y rama masculina', () => {
    const team = buildTeamRecord({
      competition,
      teamId: 't1',
      input: {
        eventId: 'POSTA_AMERICANA',
        members: ['10000001', '10000002', '10000003', '10000004', '10000005'].map((dni) => ({ dni })),
      },
      registrations: pool,
      takenDnis: new Set(),
    });
    expect(team.totalAge).toBe(36 + 41 + 46 + 31 + 34); // 188
    expect(team.ageCategoryId).toBe('T3');
    expect(team.ageCategoryName).toBe('161 a 200');
    expect(team.genderCategory).toBe('MASCULINA');
    expect(team.members.map((m) => m.order)).toEqual([1, 2, 3, 4, 5]);
  });

  it('rechaza una posta con sumatoria fuera de las categorías configuradas', () => {
    expect(() =>
      buildTeamRecord({
        competition: { ...competition, teamAgeCategories: competition.teamAgeCategories.slice(0, 2) },
        teamId: 't1',
        input: {
          eventId: 'POSTA_AMERICANA',
          members: ['10000001', '10000002', '10000003', '10000004', '10000005'].map((dni) => ({ dni })),
        },
        registrations: pool,
        takenDnis: new Set(),
      }),
    ).toThrow(/no entra en ninguna categoría/);
  });

  it('exige la cantidad exacta de integrantes', () => {
    expect(() =>
      buildTeamRecord({
        competition,
        teamId: 't1',
        input: { eventId: 'POSTA_AMERICANA', members: [{ dni: '10000001' }] },
        registrations: pool,
        takenDnis: new Set(),
      }),
    ).toThrow(/necesita 5 integrantes/);
  });

  it('no permite repetir un nadador ni usar a alguien que ya está en otro equipo', () => {
    expect(() =>
      buildTeamRecord({
        competition,
        teamId: 't1',
        input: {
          eventId: 'POSTA_AMERICANA',
          members: ['10000001', '10000001', '10000002', '10000003', '10000004'].map((dni) => ({ dni })),
        },
        registrations: pool,
        takenDnis: new Set(),
      }),
    ).toThrow(/repetido/);

    expect(() =>
      buildTeamRecord({
        competition,
        teamId: 't1',
        input: {
          eventId: 'POSTA_AMERICANA',
          members: ['10000001', '10000002', '10000003', '10000004', '10000005'].map((dni) => ({ dni })),
        },
        registrations: pool,
        takenDnis: new Set(['10000002']),
      }),
    ).toThrow(/otro equipo/);
  });

  it('usa 50m por defecto y permite que el primero nade 100m', () => {
    const team = buildTeamRecord({
      competition: { ...competition, teamAgeCategories: [] },
      teamId: 't1',
      input: {
        eventId: 'POSTA_AMERICANA',
        members: [
          { dni: '10000001', legMeters: 100 },
          { dni: '10000002' },
          { dni: '10000003' },
          { dni: '10000004' },
          { dni: '10000005' },
        ],
      },
      registrations: pool,
      takenDnis: new Set(),
    });
    expect(team.members.map((m) => m.legMeters)).toEqual([100, 50, 50, 50, 50]);
  });

  it('detecta rama mixta cuando hay hombres y mujeres', () => {
    const derived = deriveTeam(competition, [
      { ...pool.get('10000001')!, age: 36, order: 1, legMeters: 50 } as any,
      { ...pool.get('20000001')!, age: 66, order: 2, legMeters: 50 } as any,
    ]);
    expect(derived.genderCategory).toBe('MIXTA');
    expect(derived.totalAge).toBe(102);
    expect(derived.ageCategoryId).toBe('T1');
  });

  it('calcula los DNIs ocupados por otros equipos de la misma prueba', () => {
    const taken = dnisTakenByOtherTeams(
      [
        { id: 'a', eventId: 'POSTA_AMERICANA', members: [{ dni: '1' }] } as any,
        { id: 'b', eventId: 'OTRA', members: [{ dni: '2' }] } as any,
      ],
      'POSTA_AMERICANA',
    );
    expect([...taken]).toEqual(['1']);
  });
});

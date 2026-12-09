import type { AgeCategory, CompetitionEvent, TeamAgeCategory } from '@competencias/shared';

/** Categorías individuales de natación máster/club (editables en cada competencia). */
export const PRESET_INDIVIDUAL_AGE_CATEGORIES: AgeCategory[] = [
  { id: 'menores', name: 'Menores (hasta 17)', minAge: 0, maxAge: 17 },
  { id: 'pre-master', name: 'Pre-máster 18-24', minAge: 18, maxAge: 24 },
  { id: 'a', name: 'A 25-29', minAge: 25, maxAge: 29 },
  { id: 'b', name: 'B 30-34', minAge: 30, maxAge: 34 },
  { id: 'c', name: 'C 35-39', minAge: 35, maxAge: 39 },
  { id: 'd', name: 'D 40-44', minAge: 40, maxAge: 44 },
  { id: 'e', name: 'E 45-49', minAge: 45, maxAge: 49 },
  { id: 'f', name: 'F 50-54', minAge: 50, maxAge: 54 },
  { id: 'g', name: 'G 55-59', minAge: 55, maxAge: 59 },
  { id: 'h', name: 'H 60-64', minAge: 60, maxAge: 64 },
  { id: 'i', name: 'I 65+', minAge: 65, maxAge: 120 },
];

/** Categorías de posta por sumatoria de edades de los integrantes. */
export const PRESET_TEAM_AGE_CATEGORIES: TeamAgeCategory[] = [
  { id: 't1', name: 'Hasta 120', minSumAge: 0, maxSumAge: 120 },
  { id: 't2', name: '121-160', minSumAge: 121, maxSumAge: 160 },
  { id: 't3', name: '161-200', minSumAge: 161, maxSumAge: 200 },
  { id: 't4', name: '201-240', minSumAge: 201, maxSumAge: 240 },
  { id: 't5', name: '+240', minSumAge: 241, maxSumAge: 999 },
];

export const QUICK_EVENTS: { label: string; event: CompetitionEvent }[] = [
  { label: '50 libre', event: { id: 'ind-50-libre', name: '50 metros libre', kind: 'INDIVIDUAL', distanceMeters: 50 } },
  { label: '100 libre', event: { id: 'ind-100-libre', name: '100 metros libre', kind: 'INDIVIDUAL', distanceMeters: 100 } },
  { label: '50 espalda', event: { id: 'ind-50-espalda', name: '50 metros espalda', kind: 'INDIVIDUAL', distanceMeters: 50 } },
  { label: '50 pecho', event: { id: 'ind-50-pecho', name: '50 metros pecho', kind: 'INDIVIDUAL', distanceMeters: 50 } },
  { label: '50 mariposa', event: { id: 'ind-50-mariposa', name: '50 metros mariposa', kind: 'INDIVIDUAL', distanceMeters: 50 } },
  { label: 'Posta 4x50', event: { id: 'posta-4x50', name: 'Posta 4x50 libre', kind: 'POSTA', distanceMeters: 50, teamSize: 4 } },
  { label: 'Posta 4x100', event: { id: 'posta-4x100', name: 'Posta 4x100 libre', kind: 'POSTA', distanceMeters: 100, teamSize: 4 } },
];

export const TEAM_SIZE_OPTIONS = [2, 3, 4, 5, 6, 8];

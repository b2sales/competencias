import type {
  AgeCategory,
  Gender,
  TeamAgeCategory,
  TeamGenderCategory,
  TeamGenderMode,
} from './types.js';

/** Categoría individual que corresponde a una edad (o null si queda fuera de rango). */
export function findAgeCategory(age: number, categories: AgeCategory[]): AgeCategory | null {
  return categories.find((c) => age >= c.minAge && age <= c.maxAge) ?? null;
}

/** Categoría de posta según la sumatoria de edades de sus integrantes. */
export function findTeamAgeCategory(
  totalAge: number,
  categories: TeamAgeCategory[],
): TeamAgeCategory | null {
  return categories.find((c) => totalAge >= c.minSumAge && totalAge <= c.maxSumAge) ?? null;
}

/**
 * Rótulo de una categoría de posta según su rango de suma de edades.
 * Se calcula siempre desde min/max para que el nombre nunca quede desfasado del rango.
 * Ej.: 0-150 -> "Hasta 150", 151-225 -> "151 a 225", 241-999 -> "241 o más".
 */
export function formatTeamAgeRange(range: Pick<TeamAgeCategory, 'minSumAge' | 'maxSumAge'>): string {
  if (range.minSumAge === 0) return `Hasta ${range.maxSumAge}`;
  if (range.maxSumAge >= 999) return `${range.minSumAge} o más`;
  return `${range.minSumAge} a ${range.maxSumAge}`;
}

/**
 * Rama por sexo de un equipo.
 * - Sin división: UNICA.
 * - Dividido: todos M = MASCULINA, todos F = FEMENINA, mezcla = MIXTA.
 */
export function teamGenderCategory(
  genders: Gender[],
  mode: TeamGenderMode,
): TeamGenderCategory {
  if (mode === 'NONE') return 'UNICA';
  if (genders.length === 0) return 'UNICA';
  const allMale = genders.every((g) => g === 'M');
  const allFemale = genders.every((g) => g === 'F');
  if (allMale) return 'MASCULINA';
  if (allFemale) return 'FEMENINA';
  return 'MIXTA';
}

/** Etiqueta legible para la rama por sexo. */
export function teamGenderLabel(category: TeamGenderCategory): string {
  switch (category) {
    case 'MASCULINA':
      return 'Masculina';
    case 'FEMENINA':
      return 'Femenina';
    case 'MIXTA':
      return 'Mixta';
    default:
      return 'Única';
  }
}

/** Año de la categoría individual para la rama. Si no se separa por sexo, la rama es única. */
export function individualGenderKey(gender: Gender, splitByGender: boolean): string {
  if (!splitByGender) return 'UNICA';
  return gender === 'F' ? 'FEMENINO' : 'MASCULINO';
}

/**
 * Clave que agrupa resultados en el ranking por categoría.
 * Ej.: "A-25-29|FEMENINO" o "121-160|MIXTA".
 */
export function categoryKey(ageCategoryId: string | null, genderKey: string): string {
  return `${ageCategoryId ?? 'SIN_CATEGORIA'}|${genderKey}`;
}

/** Sumatoria de edades de los integrantes. */
export function sumAges(ages: number[]): number {
  return ages.reduce((acc, age) => acc + age, 0);
}

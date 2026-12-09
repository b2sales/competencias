import { describe, expect, it } from 'vitest';
import { formatTeamAgeRange } from '../categories.js';
import { teamAgeCategorySchema } from '../schemas.js';

describe('formatTeamAgeRange', () => {
  it('usa "Hasta X" cuando el mínimo es 0', () => {
    expect(formatTeamAgeRange({ minSumAge: 0, maxSumAge: 150 })).toBe('Hasta 150');
  });

  it('usa "X a Y" para rangos intermedios', () => {
    expect(formatTeamAgeRange({ minSumAge: 151, maxSumAge: 225 })).toBe('151 a 225');
  });

  it('usa "X o más" cuando el máximo es 999', () => {
    expect(formatTeamAgeRange({ minSumAge: 241, maxSumAge: 999 })).toBe('241 o más');
  });
});

describe('teamAgeCategorySchema', () => {
  it('deriva el nombre desde el rango e ignora el nombre enviado', () => {
    const parsed = teamAgeCategorySchema.parse({
      id: 'T2',
      name: '121-160',
      minSumAge: 151,
      maxSumAge: 225,
    });
    expect(parsed).toEqual({ id: 'T2', minSumAge: 151, maxSumAge: 225, name: '151 a 225' });
  });

  it('acepta una categoría sin nombre', () => {
    const parsed = teamAgeCategorySchema.parse({ id: 'T1', minSumAge: 0, maxSumAge: 150 });
    expect(parsed.name).toBe('Hasta 150');
  });

  it('rechaza mínimo mayor que máximo', () => {
    expect(() => teamAgeCategorySchema.parse({ id: 'T1', minSumAge: 200, maxSumAge: 100 })).toThrow();
  });
});

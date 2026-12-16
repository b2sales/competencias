import { describe, expect, it } from 'vitest';
import {
  TIMEKEEPER_CODE_MAX_LENGTH,
  generateTimekeeperCode,
  normalizeTimekeeperCode,
  timekeeperLoginSchema,
} from '../index.js';

describe('código de cronometristas', () => {
  it('arma 4 letras del nombre + 6 dígitos, en mayúsculas', () => {
    expect(generateTimekeeperCode('Posta Primavera 2026', () => 0.5)).toBe('POST550000');
  });

  it('quita tildes, espacios y símbolos del nombre', () => {
    expect(generateTimekeeperCode('¡Ñandú - Copa!', () => 0)).toBe('NAND100000');
  });

  it('nunca supera los 10 caracteres', () => {
    for (let i = 0; i < 200; i++) {
      const code = generateTimekeeperCode('Campeonato Interclubes de Natación', Math.random);
      expect(code.length).toBeLessThanOrEqual(TIMEKEEPER_CODE_MAX_LENGTH);
      expect(code).toMatch(/^[A-Z0-9]+$/);
    }
  });

  it('con nombres cortos o sin caracteres usables igual da un código válido', () => {
    expect(generateTimekeeperCode('Pi', () => 0)).toBe('PI100000');
    expect(generateTimekeeperCode('***', () => 0.999999)).toBe('COMP999999');
    expect(generateTimekeeperCode('', () => 0)).toBe('COMP100000');
  });

  it('el número siempre tiene 6 dígitos', () => {
    expect(generateTimekeeperCode('Copa', () => 0)).toBe('COPA100000');
    expect(generateTimekeeperCode('Copa', () => 0.999999)).toBe('COPA999999');
  });

  it('normaliza lo que escribe el usuario sin distinguir mayúsculas ni espacios', () => {
    expect(normalizeTimekeeperCode(' post 4821 ')).toBe('POST4821');
    expect(normalizeTimekeeperCode('Post-4821')).toBe('POST4821');
  });
});

describe('ingreso de cronometristas', () => {
  it('normaliza el código y exige nombre y apellido', () => {
    const parsed = timekeeperLoginSchema.parse({ code: 'post4821', firstName: ' Ana ', lastName: 'Pérez' });
    expect(parsed).toEqual({ code: 'POST4821', firstName: 'Ana', lastName: 'Pérez' });
    expect(timekeeperLoginSchema.safeParse({ code: 'post4821', firstName: '', lastName: 'Pérez' }).success).toBe(false);
    expect(timekeeperLoginSchema.safeParse({ code: '12', firstName: 'Ana', lastName: 'Pérez' }).success).toBe(false);
  });
});

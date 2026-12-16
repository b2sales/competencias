import { describe, expect, it } from 'vitest';
import {
  bestTimesByEvent,
  birthDateMatches,
  competitionPhase,
  countParticipations,
  isWithinLastTwelveMonths,
  lastTwelveMonthsRange,
  linkAccountSchema,
  pickTodayCompetitions,
  sortUpcoming,
  subtractYears,
} from '../index.js';

describe('ventana de 12 meses', () => {
  it('resta un año y ajusta el 29/02', () => {
    expect(subtractYears('2026-12-16', 1)).toBe('2025-12-16');
    expect(subtractYears('2028-02-29', 1)).toBe('2027-02-28');
    expect(subtractYears('2028-02-29', 4)).toBe('2024-02-29');
  });

  it('el rango termina hoy y empieza hace un año', () => {
    expect(lastTwelveMonthsRange('2026-12-16')).toEqual({ from: '2025-12-16', to: '2026-12-16' });
  });

  it('incluye hoy y excluye el mismo día de hace un año y las fechas futuras', () => {
    const today = '2026-12-16';
    expect(isWithinLastTwelveMonths('2026-12-16', today)).toBe(true);
    expect(isWithinLastTwelveMonths('2025-12-17', today)).toBe(true);
    expect(isWithinLastTwelveMonths('2025-12-16', today)).toBe(false);
    expect(isWithinLastTwelveMonths('2026-12-17', today)).toBe(false);
  });
});

describe('participaciones', () => {
  const today = '2026-12-16';

  it('cuenta cada competencia una vez y solo las ya realizadas', () => {
    const counts = countParticipations(
      [
        { competitionId: 'a', date: '2026-03-01' },
        { competitionId: 'a', date: '2026-03-01' },
        { competitionId: 'b', date: '2025-01-10' },
        { competitionId: 'c', date: '2026-12-16' },
        { competitionId: 'd', date: '2027-01-20' },
      ],
      today,
    );
    expect(counts).toEqual({ lastYear: 2, total: 3 });
  });

  it('sin competencias da cero', () => {
    expect(countParticipations([], today)).toEqual({ lastYear: 0, total: 0 });
  });
});

describe('mejores tiempos', () => {
  const row = (eventId: string, timeMs: number | null, status: string, competitionDate: string) => ({
    eventId,
    timeMs,
    status,
    competitionDate,
  });

  it('elige el menor tiempo OK por prueba e ignora DNS/DSQ y sin tiempo', () => {
    const best = bestTimesByEvent([
      row('50L', 31_000, 'OK', '2025-05-01'),
      row('50L', 29_500, 'OK', '2026-05-01'),
      row('50L', 25_000, 'DSQ', '2026-06-01'),
      row('100E', null, 'OK', '2026-06-01'),
      row('100E', 70_000, 'OK', '2026-07-01'),
    ]);
    expect(best.get('50L')?.timeMs).toBe(29_500);
    expect(best.get('100E')?.timeMs).toBe(70_000);
    expect(best.size).toBe(2);
  });

  it('ante un empate conserva el más antiguo', () => {
    const best = bestTimesByEvent([
      row('50L', 30_000, 'OK', '2026-05-01'),
      row('50L', 30_000, 'OK', '2025-05-01'),
    ]);
    expect(best.get('50L')?.competitionDate).toBe('2025-05-01');
  });
});

describe('vinculación con el DNI', () => {
  it('la fecha de nacimiento tiene que coincidir exactamente', () => {
    expect(birthDateMatches('1990-04-05', '1990-04-05')).toBe(true);
    expect(birthDateMatches('1990-04-05', '1990-05-04')).toBe(false);
    expect(birthDateMatches(null, '1990-04-05')).toBe(false);
    expect(birthDateMatches('', '')).toBe(false);
  });

  it('el esquema normaliza el DNI y valida la fecha', () => {
    const ok = linkAccountSchema.parse({ dni: '35.123.456', birthDate: '1990-04-05' });
    expect(ok.dni).toBe('35123456');
    expect(() => linkAccountSchema.parse({ dni: '123', birthDate: '1990-04-05' })).toThrow();
    expect(() => linkAccountSchema.parse({ dni: '35123456', birthDate: '05/04/1990' })).toThrow();
  });

  it('el perfil de un DNI nuevo puede ser parcial (se valida en el backend)', () => {
    const parsed = linkAccountSchema.parse({
      dni: '35123456',
      birthDate: '1990-04-05',
      profile: { firstName: 'Ana', lastName: 'Pérez', gender: 'F' },
    });
    expect(parsed.profile?.firstName).toBe('Ana');
  });
});

describe('competencias de hoy y próximas', () => {
  const comps = [
    { id: 'pasada', date: '2026-11-01' },
    { id: 'hoy', date: '2026-12-16' },
    { id: 'lejana', date: '2027-03-01' },
    { id: 'cercana', date: '2026-12-20' },
  ];

  it('detecta las de hoy', () => {
    expect(pickTodayCompetitions(comps, '2026-12-16').map((c) => c.id)).toEqual(['hoy']);
  });

  it('ordena las próximas desde hoy, la más cercana primero', () => {
    expect(sortUpcoming(comps, '2026-12-16').map((c) => c.id)).toEqual(['hoy', 'cercana', 'lejana']);
  });
});

describe('momento de la competencia', () => {
  // 15/12/2026 12:00 hora argentina
  const noon = Date.parse('2026-12-15T12:00:00-03:00');

  it('antes, el mismo día y después', () => {
    expect(competitionPhase('2026-12-16', noon)).toBe('before');
    expect(competitionPhase('2026-12-15', noon)).toBe('live');
    expect(competitionPhase('2026-12-14', noon)).toBe('after');
  });

  it('usa la fecha de Argentina aunque ya sea el día siguiente en UTC', () => {
    const lateNight = Date.parse('2026-12-15T23:30:00-03:00');
    expect(competitionPhase('2026-12-15', lateNight)).toBe('live');
  });
});

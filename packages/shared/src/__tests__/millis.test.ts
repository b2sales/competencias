import { describe, expect, it } from 'vitest';
import { legsPayloadSchema, liveStateSchema } from '../index.js';

describe('tiempos en milisegundos', () => {
  it('las pasadas con decimales se redondean en vez de rechazarse', () => {
    const parsed = legsPayloadSchema.parse({
      legs: [{ legNumber: 1, swimmerDni: '35123456', distanceMeters: 50, timeMs: 41234.5 }],
      finishTimeMs: 120000.4,
    });
    expect(parsed.legs[0].timeMs).toBe(41235);
    expect(parsed.finishTimeMs).toBe(120000);
  });

  it('sigue rechazando tiempos negativos', () => {
    expect(() =>
      legsPayloadSchema.parse({
        legs: [{ legNumber: 1, swimmerDni: '35123456', distanceMeters: 50, timeMs: -1 }],
      }),
    ).toThrow();
  });

  it('el latido acepta decimales y null', () => {
    expect(liveStateSchema.parse({ postaElapsedMs: 1000.5, legElapsedMs: null }).postaElapsedMs).toBe(1001);
    expect(liveStateSchema.parse({}).legElapsedMs).toBeNull();
  });
});

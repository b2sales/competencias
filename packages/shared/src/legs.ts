import type { Leg, LegDistance } from './types.js';

/**
 * Rotación de una posta americana: cada integrante nada una pasada en orden,
 * y al terminar el último vuelve a salir el primero.
 *
 * @param orderedDnis DNIs en orden de salida (1°, 2°, ..., n°)
 * @param legNumber número de pasada, comenzando en 1
 */
export function swimmerForLeg(orderedDnis: string[], legNumber: number): string | null {
  if (orderedDnis.length === 0 || legNumber < 1) return null;
  return orderedDnis[(legNumber - 1) % orderedDnis.length];
}

/** Ronda (vuelta completa de la posta) a la que pertenece una pasada. */
export function roundForLeg(legNumber: number, teamSize: number): number {
  return Math.ceil(legNumber / teamSize);
}

/** Distancia que le toca nadar a un integrante en su pasada (default del equipo o personalizada). */
export function legDistanceFor(
  member: { legMeters: LegDistance },
  fallback: LegDistance,
): LegDistance {
  return member.legMeters ?? fallback;
}

/** Metros totales de una posta: suma de pasadas más metros parciales al cierre. */
export function totalDistance(legs: Pick<Leg, 'distanceMeters'>[], extraMeters = 0): number {
  return legs.reduce((acc, leg) => acc + leg.distanceMeters, 0) + extraMeters;
}

/** Mejor, peor y promedio de tiempo por pasada de un nadador (útil para estadísticas). */
export function legTimeSummary(times: number[]): { best: number; worst: number; average: number } | null {
  if (times.length === 0) return null;
  const sum = times.reduce((acc, t) => acc + t, 0);
  return {
    best: Math.min(...times),
    worst: Math.max(...times),
    average: Math.round(sum / times.length),
  };
}

import type { TimekeeperSession } from '../auth.js';

export interface Claims {
  sub?: string;
  email?: string;
  [key: string]: unknown;
}

/** Contexto que recibe cada handler después de pasar por el router. */
export interface Ctx {
  params: Record<string, string>;
  body: unknown;
  query: Record<string, string | undefined>;
  /** IP de origen del pedido (para limitar intentos de ingreso). */
  sourceIp?: string;
  /** Claims del JWT de Cognito (solo rutas de organizador). */
  claims?: Claims;
  /** Sesión del cronometrista (solo rutas de cronometraje con código). */
  timekeeper?: TimekeeperSession;
}

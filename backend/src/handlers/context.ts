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
  /** Claims del JWT de Cognito (solo rutas de organizador). */
  claims?: Claims;
  /** Id del profesor autenticado (solo rutas de cronometraje de profesor). */
  teacherId?: string;
}

/** Grupo de Cognito que habilita el panel de administración. */
export const ORGANIZER_GROUP = 'organizadores';

/**
 * Grupos del usuario según los claims del JWT. API Gateway (HTTP API) entrega `cognito:groups`
 * como texto, por ejemplo "[organizadores]" o "[a b]"; según el origen puede venir también como lista o JSON.
 */
export function groupsFromClaims(claims: Record<string, unknown> | undefined): string[] {
  const raw = claims?.['cognito:groups'];
  if (Array.isArray(raw)) return raw.map(String);
  if (typeof raw !== 'string') return [];
  const text = raw.trim();
  if (!text) return [];
  if (text.startsWith('[') && text.endsWith(']')) {
    const inner = text.slice(1, -1).trim();
    if (!inner) return [];
    if (inner.startsWith('"')) {
      try {
        return (JSON.parse(text) as unknown[]).map(String);
      } catch {
        // cae al separador por espacios / comas
      }
    }
    return inner.split(/[\s,]+/).filter(Boolean);
  }
  return text.split(/[\s,]+/).filter(Boolean);
}

export function isOrganizer(claims: Record<string, unknown> | undefined): boolean {
  return groupsFromClaims(claims).includes(ORGANIZER_GROUP);
}

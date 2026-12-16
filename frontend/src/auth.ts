import { fetchAuthSession, getCurrentUser } from 'aws-amplify/auth';

/** Grupo de Cognito que habilita el panel de administración (lo exige también la API). */
export const ORGANIZER_GROUP = 'organizadores';

export type AccountKind = 'none' | 'organizer' | 'competitor';

/** Grupos del usuario según el ID token (los grupos viajan en `cognito:groups`). */
export function groupsFromPayload(payload: Record<string, unknown> | undefined): string[] {
  const raw = payload?.['cognito:groups'];
  return Array.isArray(raw) ? raw.map(String) : [];
}

/** Quién está logueado: organizador (grupo `organizadores`), competidor (cualquier otra cuenta) o nadie. */
export async function currentAccountKind(options: { refreshIfNoGroup?: boolean } = {}): Promise<AccountKind> {
  try {
    await getCurrentUser();
  } catch {
    return 'none';
  }
  try {
    let session = await fetchAuthSession();
    let groups = groupsFromPayload(session.tokens?.idToken?.payload as Record<string, unknown> | undefined);
    // Un token emitido antes de que la cuenta entrara al grupo no lo trae: se renueva una vez para tomarlo.
    if (!groups.includes(ORGANIZER_GROUP) && options.refreshIfNoGroup) {
      session = await fetchAuthSession({ forceRefresh: true });
      groups = groupsFromPayload(session.tokens?.idToken?.payload as Record<string, unknown> | undefined);
    }
    return groups.includes(ORGANIZER_GROUP) ? 'organizer' : 'competitor';
  } catch {
    return 'none';
  }
}

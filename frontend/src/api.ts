import { fetchAuthSession } from 'aws-amplify/auth';
import { getTeacherSession, markTeacherSessionInvalid } from './session';
import { serverClock } from './serverClock';

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

/**
 * Cliente HTTP del panel. Elige el token según la ruta:
 * - /api/timekeeper/* usa la sesión del cronometrista (código de la competencia).
 * - el resto usa el ID token de Cognito del organizador (si existe).
 */
async function authorizationHeader(path: string): Promise<string | undefined> {
  if (path.startsWith('/api/timekeeper')) {
    const session = getTeacherSession();
    return session ? `Bearer ${session.token}` : undefined;
  }
  if (path.startsWith('/api/public') || path.startsWith('/api/teacher-auth')) return undefined;
  try {
    const session = await fetchAuthSession();
    const token = session.tokens?.idToken?.toString();
    return token ? `Bearer ${token}` : undefined;
  } catch {
    return undefined;
  }
}

export async function request<T = any>(
  path: string,
  options: { method?: Method; body?: unknown; keepalive?: boolean } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  const auth = await authorizationHeader(path);
  if (auth) headers.authorization = auth;

  const sentAt = Date.now();
  const response = await fetch(path, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    // Permite que el pedido termine aunque la pestaña se cierre (por ejemplo al liberar un equipo).
    keepalive: options.keepalive,
  });

  if (response.status === 204) return undefined as T;

  const text = await response.text();
  const receivedAt = Date.now();
  const data = text ? safeJson(text) : {};
  if (!response.ok) {
    const message = (data as { message?: string }).message ?? `Error ${response.status}`;
    // Sesión del cronometrista inválida: se avisa en pantalla sin borrar los tiempos guardados en el celular.
    if (response.status === 401 && path.startsWith('/api/timekeeper')) markTeacherSessionInvalid();
    throw new HttpError(response.status, message);
  }
  // Cada respuesta con la hora del servidor calibra el reloj compartido (largadas de series).
  const serverNow = (data as { serverNow?: unknown }).serverNow;
  if (typeof serverNow === 'number') serverClock.sample(serverNow, sentAt, receivedAt);
  return data as T;
}

function safeJson(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return { message: 'Respuesta inesperada del servidor' };
  }
}

export const api = {
  get: <T = any>(path: string) => request<T>(path),
  post: <T = any>(path: string, body?: unknown) => request<T>(path, { method: 'POST', body }),
  put: <T = any>(path: string, body?: unknown) => request<T>(path, { method: 'PUT', body }),
  del: <T = any>(path: string) => request<T>(path, { method: 'DELETE' }),
  /** POST que sigue aunque se cierre la pestaña (liberar un equipo al salir). */
  postKeepalive: <T = any>(path: string, body?: unknown) => request<T>(path, { method: 'POST', body, keepalive: true }),
};

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return 'Ocurrió un error inesperado';
}

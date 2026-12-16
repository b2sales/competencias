import { randomBytes } from 'node:crypto';
import {
  ApiGatewayManagementApiClient,
  PostToConnectionCommand,
} from '@aws-sdk/client-apigatewaymanagementapi';
import type { RealtimeMessage } from '@competencias/shared';
import { deleteItem, getItem, putItem, queryPartition, takeItem } from './db.js';
import { keys, prefixes } from './keys.js';

/**
 * Avisos en tiempo real por WebSocket (API Gateway). Los mensajes son chicos y solo dicen qué cambió:
 * el cliente vuelve a pedir los datos al endpoint de siempre. Si el WebSocket no está configurado
 * (desarrollo local, pruebas) todo esto es un no-op y los clientes siguen con la consulta periódica.
 */

export type WsRole = 'organizer' | 'timekeeper' | 'competitor' | 'viewer';

/**
 * Quiénes reciben el mensaje:
 * - all: organizador y cronometristas (competidores y público solo reciben series y tablero, no las reservas de equipos);
 * - viewers: organizador/monitor, competidores y público (cambios del tablero);
 * - organizer: solo organizador y monitor.
 */
export type Audience = 'all' | 'viewers' | 'organizer';

/** Pura: decide si una conexión con ese rol recibe el mensaje. */
export function shouldDeliver(role: string, audience: Audience, type: Outgoing['type']): boolean {
  if (audience === 'organizer') return role === 'organizer';
  if (audience === 'viewers') return role === 'organizer' || role === 'competitor' || role === 'viewer';
  return (role !== 'competitor' && role !== 'viewer') || type !== 'locks';
}

export type Outgoing = { type: 'heat'; heatId?: string } | { type: 'board' } | { type: 'locks'; teamId: string };

const TICKET_TTL_MS = 30_000;
/** API Gateway corta cualquier conexión a las 2 h; se limpia el registro un poco después. */
const CONNECTION_TTL_SECONDS = 3 * 60 * 60;

let cachedClient: { endpoint: string; client: ApiGatewayManagementApiClient } | null = null;

function managementClient(endpoint: string): ApiGatewayManagementApiClient {
  if (!cachedClient || cachedClient.endpoint !== endpoint) {
    cachedClient = { endpoint, client: new ApiGatewayManagementApiClient({ endpoint }) };
  }
  return cachedClient.client;
}

function isGone(error: unknown): boolean {
  const err = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  return err?.name === 'GoneException' || err?.$metadata?.httpStatusCode === 410;
}

/** Envía un mensaje a una conexión. Devuelve false si la conexión ya no existe. */
export async function sendToConnection(
  endpoint: string,
  connectionId: string,
  message: RealtimeMessage,
): Promise<boolean> {
  try {
    await managementClient(endpoint).send(
      new PostToConnectionCommand({ ConnectionId: connectionId, Data: Buffer.from(JSON.stringify(message)) }),
    );
    return true;
  } catch (error) {
    if (isGone(error)) return false;
    console.warn('No se pudo avisar a una conexión', connectionId, error);
    return true;
  }
}

/** Publica un aviso a las conexiones abiertas de la competencia. Nunca lanza: el pedido original no debe fallar. */
export async function publish(competitionId: string, message: Outgoing, audience: Audience = 'all'): Promise<void> {
  const endpoint = process.env.WS_MANAGEMENT_URL;
  if (!endpoint) return;
  try {
    const items = await queryPartition(keys.competitionPrefix(competitionId), prefixes.wsConnection);
    const targets = items.filter((item) => shouldDeliver(String(item.role), audience, message.type));
    if (targets.length === 0) return;
    const payload = { ...message, serverNow: Date.now() } as RealtimeMessage;
    await Promise.allSettled(
      targets.map(async (item) => {
        const connectionId = item.connectionId as string;
        const alive = await sendToConnection(endpoint, connectionId, payload);
        if (!alive) await unregisterConnection(connectionId, competitionId);
      }),
    );
  } catch (error) {
    console.warn('No se pudo publicar el aviso en tiempo real', error);
  }
}

/* ------------------------------ Conexiones -------------------------------- */

export async function registerConnection(
  connectionId: string,
  competitionId: string,
  role: WsRole,
  sessionId: string | null,
): Promise<void> {
  const ttl = Math.floor(Date.now() / 1000) + CONNECTION_TTL_SECONDS;
  await Promise.all([
    putItem({
      ...keys.wsConnection(competitionId, connectionId),
      entityType: 'WS_CONNECTION',
      connectionId,
      role,
      sessionId,
      connectedAt: Date.now(),
      ttl,
    }),
    putItem({
      ...keys.wsConnectionLookup(connectionId),
      entityType: 'WS_LOOKUP',
      competitionId,
      ttl,
    }),
  ]);
}

/** Borra la conexión (si se conoce la competencia la usa; si no, la busca por connectionId). */
export async function unregisterConnection(connectionId: string, competitionId?: string): Promise<void> {
  const lookup = keys.wsConnectionLookup(connectionId);
  let compId = competitionId;
  if (!compId) {
    const item = await getItem(lookup.PK, lookup.SK);
    compId = item?.competitionId as string | undefined;
  }
  if (compId) {
    const k = keys.wsConnection(compId, connectionId);
    await deleteItem(k.PK, k.SK);
  }
  await deleteItem(lookup.PK, lookup.SK);
}

/* -------------------------------- Tickets --------------------------------- */

export interface WsTicket {
  competitionId: string;
  role: WsRole;
  sessionId: string | null;
}

/** Ticket de un solo uso (30 s) para abrir el WebSocket sin dejar el token en la URL. */
export async function issueTicket(ticket: WsTicket, now: number = Date.now()): Promise<{ ticket: string; expiresAt: number }> {
  const token = randomBytes(24).toString('base64url');
  const expiresAt = now + TICKET_TTL_MS;
  await putItem({
    ...keys.wsTicket(token),
    entityType: 'WS_TICKET',
    ...ticket,
    expiresAt,
    ttl: Math.ceil(expiresAt / 1000) + 300,
  });
  return { ticket: token, expiresAt };
}

/** Consume el ticket: sirve una sola vez y solo hasta que vence. */
export async function consumeTicket(token: string | undefined, now: number = Date.now()): Promise<WsTicket | null> {
  if (!token || !/^[A-Za-z0-9_-]{20,80}$/.test(token)) return null;
  const k = keys.wsTicket(token);
  const item = await takeItem(k.PK, k.SK);
  if (!item || (item.expiresAt as number) <= now) return null;
  return {
    competitionId: item.competitionId as string,
    role: item.role as WsRole,
    sessionId: (item.sessionId as string | null) ?? null,
  };
}

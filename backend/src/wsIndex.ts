import type { APIGatewayProxyResultV2, APIGatewayProxyWebsocketEventV2 } from 'aws-lambda';
import { consumeTicket, registerConnection, sendToConnection, unregisterConnection } from './realtime.js';

/**
 * Lambda del WebSocket (API Gateway):
 * - $connect: valida el ticket de un solo uso y registra la conexión en la competencia.
 * - $disconnect: borra el registro.
 * - ping: el cliente lo manda cada pocos minutos para que API Gateway no corte por inactividad.
 */
export const handler = async (event: APIGatewayProxyWebsocketEventV2 & {
  queryStringParameters?: Record<string, string | undefined>;
}): Promise<APIGatewayProxyResultV2> => {
  const { routeKey, connectionId, domainName, stage } = event.requestContext;

  try {
    if (routeKey === '$connect') {
      const ticket = await consumeTicket(event.queryStringParameters?.ticket);
      if (!ticket) return { statusCode: 401, body: 'Ticket inválido o vencido' };
      await registerConnection(connectionId, ticket.competitionId, ticket.role, ticket.sessionId);
      return { statusCode: 200, body: 'ok' };
    }

    if (routeKey === '$disconnect') {
      await unregisterConnection(connectionId);
      return { statusCode: 200, body: 'bye' };
    }

    if (routeKey === 'ping') {
      await sendToConnection(`https://${domainName}/${stage}`, connectionId, { type: 'pong', serverNow: Date.now() });
      return { statusCode: 200, body: 'pong' };
    }
  } catch (error) {
    console.error('Error en el WebSocket', routeKey, error);
    return { statusCode: 500, body: 'error' };
  }

  return { statusCode: 200, body: 'ok' };
};

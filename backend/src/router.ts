import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import type { Ctx } from './handlers/context.js';
import { parseBody, unauthorized, forbidden, notFound, errorResponse } from './http.js';
import { verifyTimekeeperToken } from './auth.js';
import { isOrganizer } from './groups.js';
import * as competitions from './handlers/competitions.js';
import * as publicHandlers from './handlers/public.js';
import * as timekeeperAuth from './handlers/timekeeperAuth.js';
import * as timekeeper from './handlers/timekeeper.js';
import * as swimmers from './handlers/swimmers.js';
import * as schedule from './handlers/schedule.js';
import * as stats from './handlers/stats.js';
import * as me from './handlers/me.js';
import * as media from './handlers/media.js';

/**
 * Autenticación por grupo de rutas:
 * - public: sin credenciales (inscripción por QR, ingreso de cronometristas con código).
 * - timekeeper: JWT de sesión del cronometrista (validado aquí).
 * - organizer: JWT de Cognito validado por el authorizer de API Gateway y con el grupo `organizadores`.
 * - competitor: JWT de Cognito de cualquier cuenta registrada (panel del competidor, vinculada a un DNI).
 */
type Auth = 'public' | 'timekeeper' | 'organizer' | 'competitor';
type Handler = (ctx: Ctx) => Promise<APIGatewayProxyStructuredResultV2> | APIGatewayProxyStructuredResultV2;

interface Route {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  regex: RegExp;
  paramNames: string[];
  auth: Auth;
  handler: Handler;
}

function compile(method: Route['method'], path: string, auth: Auth, handler: Handler): Route {
  const paramNames: string[] = [];
  const source = path.replace(/:([A-Za-z]+)/g, (_, name: string) => {
    paramNames.push(name);
    return '([^/]+)';
  });
  return { method, regex: new RegExp(`^${source}$`), paramNames, auth, handler };
}

const routes: Route[] = [
  // Públicas
  compile('GET', '/api/public/competitions/:id', 'public', publicHandlers.getPublicCompetition),
  compile('GET', '/api/public/competitions/:id/registrations/:dni', 'public', publicHandlers.getPublicRegistration),
  compile('DELETE', '/api/public/competitions/:id/registrations/:dni', 'public', publicHandlers.cancelPublicRegistration),
  compile('GET', '/api/public/swimmers/:dni', 'public', publicHandlers.getSwimmerProfile),
  compile('POST', '/api/public/competitions/:id/registrations', 'public', publicHandlers.registerSwimmer),
  compile('GET', '/api/public/competitions/:id/live-board', 'public', schedule.getPublicLiveBoard),
  compile('POST', '/api/public/competitions/:id/ws-ticket', 'public', schedule.publicWsTicket),
  compile('POST', '/api/teacher-auth/login', 'public', timekeeperAuth.login),

  // Cronometrista (ingresa con el código de la competencia)
  compile('GET', '/api/timekeeper/competitions/:id/approval', 'timekeeper', timekeeper.teacherApproval),
  compile('GET', '/api/timekeeper/competitions/:id', 'timekeeper', timekeeper.teacherView),
  compile('GET', '/api/timekeeper/competitions/:id/locks', 'timekeeper', timekeeper.teacherLocks),
  compile('POST', '/api/timekeeper/competitions/:id/teams/:teamId/claim', 'timekeeper', timekeeper.teacherClaim),
  compile('POST', '/api/timekeeper/competitions/:id/teams/:teamId/heartbeat', 'timekeeper', timekeeper.teacherHeartbeat),
  compile('POST', '/api/timekeeper/competitions/:id/teams/:teamId/release', 'timekeeper', timekeeper.teacherRelease),
  compile('GET', '/api/timekeeper/competitions/:id/teams/:teamId/live', 'timekeeper', timekeeper.teacherLive),
  compile('PUT', '/api/timekeeper/competitions/:id/teams/:teamId/order', 'timekeeper', timekeeper.teacherSetOrder),
  compile('PUT', '/api/timekeeper/competitions/:id/teams/:teamId/legs', 'timekeeper', timekeeper.teacherSaveLegs),
  compile('GET', '/api/timekeeper/competitions/:id/teams/:teamId/heat', 'timekeeper', timekeeper.teacherHeat),
  compile('POST', '/api/timekeeper/competitions/:id/ws-ticket', 'timekeeper', timekeeper.teacherWsTicket),

  // Competidor (cuenta de Cognito vinculada a un DNI)
  compile('GET', '/api/me', 'competitor', me.getMe),
  compile('POST', '/api/me/link', 'competitor', me.linkAccount),
  compile('PUT', '/api/me/profile', 'competitor', me.updateMyProfile),
  compile('GET', '/api/me/dashboard', 'competitor', me.getDashboard),
  compile('GET', '/api/me/live', 'competitor', me.getLive),
  compile('GET', '/api/me/gallery-news', 'competitor', me.getGalleryNews),
  compile('POST', '/api/me/competitions/:id/gallery-seen', 'competitor', me.markGallerySeen),
  compile('GET', '/api/me/competitions/:id/legs', 'competitor', me.getCompetitionLegs),
  compile('GET', '/api/me/competitions/:id/media', 'competitor', media.listMedia),
  compile('POST', '/api/me/competitions/:id/media', 'competitor', media.startMediaUpload),
  compile('POST', '/api/me/competitions/:id/media/:mediaId/complete', 'competitor', media.completeMediaUpload),
  compile('DELETE', '/api/me/competitions/:id/media/:mediaId', 'competitor', media.deleteMedia),
  compile('PUT', '/api/me/competitions/:id/media/:mediaId/reaction', 'competitor', media.setMediaReaction),
  compile('POST', '/api/me/competitions/:id/ws-ticket', 'competitor', me.competitorWsTicket),

  // Organizador (Cognito, grupo organizadores)
  compile('GET', '/api/competitions', 'organizer', competitions.listCompetitions),
  compile('POST', '/api/competitions', 'organizer', competitions.createCompetition),
  compile('GET', '/api/competitions/:id', 'organizer', competitions.getCompetition),
  compile('PUT', '/api/competitions/:id', 'organizer', competitions.updateCompetition),
  compile('DELETE', '/api/competitions/:id', 'organizer', competitions.deleteCompetition),
  compile('GET', '/api/competitions/:id/media', 'organizer', media.listMedia),
  compile('POST', '/api/competitions/:id/media', 'organizer', media.startMediaUpload),
  compile('POST', '/api/competitions/:id/media/:mediaId/complete', 'organizer', media.completeMediaUpload),
  compile('DELETE', '/api/competitions/:id/media/:mediaId', 'organizer', media.deleteMedia),
  compile('PUT', '/api/competitions/:id/media/:mediaId/reaction', 'organizer', media.setMediaReaction),
  compile('POST', '/api/competitions/:id/timekeeper-code', 'organizer', competitions.regenerateTimekeeperCode),

  compile('GET', '/api/competitions/:id/registrations', 'organizer', competitions.listRegistrations),
  compile('POST', '/api/competitions/:id/registrations', 'organizer', competitions.createRegistration),
  compile('PUT', '/api/competitions/:id/registrations/:dni', 'organizer', competitions.updateRegistration),
  compile('DELETE', '/api/competitions/:id/registrations/:dni', 'organizer', competitions.deleteRegistration),

  compile('GET', '/api/competitions/:id/teams', 'organizer', competitions.listTeams),
  compile('POST', '/api/competitions/:id/teams', 'organizer', competitions.createTeam),
  compile('PUT', '/api/competitions/:id/teams/:teamId', 'organizer', competitions.updateTeam),
  compile('DELETE', '/api/competitions/:id/teams/:teamId', 'organizer', competitions.deleteTeam),

  compile('GET', '/api/competitions/:id/results', 'organizer', competitions.getResults),
  compile('PUT', '/api/competitions/:id/results', 'organizer', competitions.putIndividualResults),
  compile('PUT', '/api/competitions/:id/teams/:teamId/position', 'organizer', competitions.setTeamPosition),

  compile('GET', '/api/competitions/:id/timekeeper-view', 'organizer', timekeeper.organizerView),
  compile('GET', '/api/competitions/:id/locks', 'organizer', timekeeper.organizerLocks),
  compile('GET', '/api/competitions/:id/timekeepers/requests', 'organizer', timekeeper.organizerTimekeeperRequests),
  compile('POST', '/api/competitions/:id/timekeepers/:sessionId/approve', 'organizer', timekeeper.organizerApproveTimekeeper),
  compile('PUT', '/api/competitions/:id/timekeepers/:sessionId/teams', 'organizer', timekeeper.organizerAssignTimekeeperTeams),
  compile('POST', '/api/competitions/:id/timekeepers/:sessionId/revoke', 'organizer', timekeeper.organizerRevokeTimekeeper),
  compile('DELETE', '/api/competitions/:id/teams/:teamId/lock', 'organizer', timekeeper.organizerReleaseLock),
  compile('PUT', '/api/competitions/:id/teams/:teamId/order', 'organizer', timekeeper.organizerSetOrder),
  compile('PUT', '/api/competitions/:id/teams/:teamId/legs', 'organizer', timekeeper.organizerSaveLegs),
  compile('GET', '/api/competitions/:id/teams/:teamId/heat', 'organizer', timekeeper.organizerHeat),

  // Programación y gestión en vivo (solo posta americana)
  compile('GET', '/api/competitions/:id/schedule', 'organizer', schedule.getSchedule),
  compile('PUT', '/api/competitions/:id/schedule', 'organizer', schedule.putSchedule),
  compile('POST', '/api/competitions/:id/schedule/move', 'organizer', schedule.moveTeam),
  compile('PUT', '/api/competitions/:id/heats/:heatId/lanes', 'organizer', schedule.setHeatLanes),
  compile('POST', '/api/competitions/:id/heats/:heatId/start', 'organizer', schedule.startHeat),
  compile('POST', '/api/competitions/:id/heats/:heatId/end', 'organizer', schedule.endHeat),
  compile('POST', '/api/competitions/:id/heats/:heatId/reset', 'organizer', schedule.resetHeat),
  compile('GET', '/api/competitions/:id/live-board', 'organizer', schedule.getLiveBoard),
  compile('POST', '/api/competitions/:id/ws-ticket', 'organizer', schedule.organizerWsTicket),

  compile('GET', '/api/stats/competitions/:id', 'organizer', stats.competitionStats),
  compile('GET', '/api/stats/competitions/:id/legs', 'organizer', stats.competitionLegs),
  compile('GET', '/api/stats/swimmers', 'organizer', stats.swimmersList),
  compile('GET', '/api/stats/swimmers/ranking', 'organizer', stats.swimmersRanking),
  compile('GET', '/api/stats/swimmers/:dni', 'organizer', stats.swimmerDetail),
  compile('GET', '/api/stats/teams', 'organizer', stats.teamsStats),

  compile('GET', '/api/swimmers', 'organizer', swimmers.listSwimmers),
  compile('POST', '/api/swimmers', 'organizer', swimmers.createSwimmer),
  compile('PUT', '/api/swimmers/:dni', 'organizer', swimmers.updateSwimmer),
];

function readBody(event: APIGatewayProxyEventV2): unknown {
  const raw = event.body && event.isBase64Encoded
    ? Buffer.from(event.body, 'base64').toString('utf8')
    : event.body;
  return parseBody(raw);
}

/**
 * IP del visitante. El tráfico llega por CloudFront, así que `sourceIp` es la del borde de CloudFront;
 * CloudFront agrega la IP real al final de X-Forwarded-For (lo anterior puede venir falsificado).
 */
export function clientIp(event: APIGatewayProxyEventV2): string {
  const forwarded = event.headers?.['x-forwarded-for'];
  const last = forwarded?.split(',').pop()?.trim();
  return last || event.requestContext.http.sourceIp;
}

export async function dispatch(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> {
  const method = event.requestContext.http.method.toUpperCase() as Route['method'];
  const path = event.rawPath.replace(/\/+$/, '') || '/';

  for (const route of routes) {
    if (route.method !== method) continue;
    const match = path.match(route.regex);
    if (!match) continue;

    const params: Record<string, string> = {};
    route.paramNames.forEach((name, index) => {
      params[name] = decodeURIComponent(match[index + 1]);
    });

    const ctx: Ctx = {
      params,
      body: readBody(event),
      query: event.queryStringParameters ?? {},
      sourceIp: clientIp(event),
    };

    if (route.auth === 'timekeeper') {
      ctx.timekeeper = await verifyTimekeeperToken(event.headers.authorization ?? event.headers.Authorization);
    }
    if (route.auth === 'organizer' || route.auth === 'competitor') {
      const claims = (event.requestContext as any).authorizer?.jwt?.claims;
      if (!claims) throw unauthorized(route.auth === 'organizer' ? 'Iniciá sesión como organizador' : 'Iniciá sesión');
      // El pool de Cognito también tiene competidores: el panel de administración exige el grupo `organizadores`.
      if (route.auth === 'organizer' && !isOrganizer(claims)) {
        throw forbidden('Esta cuenta no tiene permisos de organizador');
      }
      if (route.auth === 'competitor' && !claims.sub) throw unauthorized('Iniciá sesión');
      ctx.claims = claims;
    }

    return route.handler(ctx);
  }

  throw notFound('Ruta no encontrada');
}

export async function handleEvent(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    return await dispatch(event);
  } catch (error) {
    const response = errorResponse(error);
    if (response.statusCode && response.statusCode < 500) {
      // Deja rastro de los rechazos (4xx) para poder diagnosticar errores que ve el usuario.
      console.warn(
        JSON.stringify({
          rejected: response.statusCode,
          route: `${event.requestContext?.http?.method ?? '?'} ${event.rawPath}`,
          body: response.body,
        }),
      );
    }
    return response;
  }
}

import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import type { Ctx } from './handlers/context.js';
import { parseBody, unauthorized, notFound, errorResponse } from './http.js';
import { verifyTeacherToken } from './auth.js';
import * as competitions from './handlers/competitions.js';
import * as publicHandlers from './handlers/public.js';
import * as teacherAuth from './handlers/teacherAuth.js';
import * as timekeeper from './handlers/timekeeper.js';
import * as teachers from './handlers/teachers.js';
import * as swimmers from './handlers/swimmers.js';
import * as stats from './handlers/stats.js';

/**
 * Autenticación por grupo de rutas:
 * - public: sin credenciales (inscripción por QR, login de profesores).
 * - teacher: JWT de sesión del profesor cronometrista (validado aquí).
 * - organizer: JWT de Cognito validado por el authorizer de API Gateway.
 */
type Auth = 'public' | 'teacher' | 'organizer';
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
  compile('POST', '/api/teacher-auth/request-code', 'public', teacherAuth.requestCode),
  compile('POST', '/api/teacher-auth/verify-code', 'public', teacherAuth.verifyCode),

  // Profesor cronometrista
  compile('GET', '/api/timekeeper/competitions', 'teacher', timekeeper.teacherListCompetitions),
  compile('GET', '/api/timekeeper/competitions/:id', 'teacher', timekeeper.teacherView),
  compile('PUT', '/api/timekeeper/competitions/:id/teams/:teamId/order', 'teacher', timekeeper.teacherSetOrder),
  compile('PUT', '/api/timekeeper/competitions/:id/teams/:teamId/legs', 'teacher', timekeeper.teacherSaveLegs),

  // Organizador (Cognito)
  compile('GET', '/api/competitions', 'organizer', competitions.listCompetitions),
  compile('POST', '/api/competitions', 'organizer', competitions.createCompetition),
  compile('GET', '/api/competitions/:id', 'organizer', competitions.getCompetition),
  compile('PUT', '/api/competitions/:id', 'organizer', competitions.updateCompetition),
  compile('DELETE', '/api/competitions/:id', 'organizer', competitions.deleteCompetition),
  compile('PUT', '/api/competitions/:id/timekeepers', 'organizer', competitions.setTimekeepers),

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
  compile('PUT', '/api/competitions/:id/teams/:teamId/order', 'organizer', timekeeper.organizerSetOrder),
  compile('PUT', '/api/competitions/:id/teams/:teamId/legs', 'organizer', timekeeper.organizerSaveLegs),

  compile('GET', '/api/stats/competitions/:id', 'organizer', stats.competitionStats),
  compile('GET', '/api/stats/swimmers', 'organizer', stats.swimmersList),
  compile('GET', '/api/stats/swimmers/:dni', 'organizer', stats.swimmerDetail),
  compile('GET', '/api/stats/teams', 'organizer', stats.teamsStats),

  compile('GET', '/api/swimmers', 'organizer', swimmers.listSwimmers),
  compile('POST', '/api/swimmers', 'organizer', swimmers.createSwimmer),
  compile('PUT', '/api/swimmers/:dni', 'organizer', swimmers.updateSwimmer),

  compile('GET', '/api/teachers', 'organizer', teachers.listTeachers),
  compile('POST', '/api/teachers', 'organizer', teachers.createTeacher),
  compile('PUT', '/api/teachers/:id', 'organizer', teachers.updateTeacher),
];

function readBody(event: APIGatewayProxyEventV2): unknown {
  const raw = event.body && event.isBase64Encoded
    ? Buffer.from(event.body, 'base64').toString('utf8')
    : event.body;
  return parseBody(raw);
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
    };

    if (route.auth === 'teacher') {
      ctx.teacherId = await verifyTeacherToken(event.headers.authorization ?? event.headers.Authorization);
    }
    if (route.auth === 'organizer') {
      const claims = (event.requestContext as any).authorizer?.jwt?.claims;
      if (!claims) throw unauthorized('Iniciá sesión como organizador');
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
    return errorResponse(error);
  }
}

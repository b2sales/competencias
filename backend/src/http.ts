import type { APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { ZodError } from 'zod';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export const badRequest = (message: string) => new ApiError(400, message);
export const unauthorized = (message = 'No autorizado') => new ApiError(401, message);
export const forbidden = (message = 'Sin permisos') => new ApiError(403, message);
export const notFound = (message = 'No encontrado') => new ApiError(404, message);
export const conflict = (message: string) => new ApiError(409, message);
export const tooManyRequests = (message: string) => new ApiError(429, message);
export const unprocessable = (message: string) => new ApiError(422, message);

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
};

export function ok(body: unknown, status = 200): APIGatewayProxyStructuredResultV2 {
  return { statusCode: status, headers: JSON_HEADERS, body: JSON.stringify(body) };
}

export function noContent(): APIGatewayProxyStructuredResultV2 {
  return { statusCode: 204, headers: JSON_HEADERS, body: '' };
}

export function errorResponse(error: unknown): APIGatewayProxyStructuredResultV2 {
  if (error instanceof ApiError) {
    return { statusCode: error.status, headers: JSON_HEADERS, body: JSON.stringify({ message: error.message }) };
  }
  if (error instanceof ZodError) {
    const message = error.issues.map((issue) => issue.message).join('. ');
    return { statusCode: 400, headers: JSON_HEADERS, body: JSON.stringify({ message, issues: error.issues }) };
  }
  console.error('Error no controlado', error);
  return {
    statusCode: 500,
    headers: JSON_HEADERS,
    body: JSON.stringify({ message: 'Error interno del servidor' }),
  };
}

/** Parsea el body JSON; devuelve {} si no hay body. */
export function parseBody(raw: string | undefined | null): unknown {
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw badRequest('El cuerpo de la solicitud no es JSON válido');
  }
}

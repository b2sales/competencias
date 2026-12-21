/** Construcción centralizada de claves de la single-table. */

export const keys = {
  competition: (id: string) => ({ PK: `COMP#${id}`, SK: 'METADATA' }),
  competitionPrefix: (id: string) => `COMP#${id}`,
  registration: (compId: string, dni: string) => ({ PK: `COMP#${compId}`, SK: `REG#${dni}` }),
  team: (compId: string, teamId: string) => ({ PK: `COMP#${compId}`, SK: `TEAM#${teamId}` }),
  individualResult: (compId: string, eventId: string, dni: string) => ({
    PK: `COMP#${compId}`,
    SK: `RES#IND#${eventId}#${dni}`,
  }),
  teamResult: (compId: string, eventId: string, teamId: string) => ({
    PK: `COMP#${compId}`,
    SK: `RES#TEAM#${eventId}#${teamId}`,
  }),
  /** Reserva del equipo por un cronometrista (dentro de la partición de la competencia). */
  teamLock: (compId: string, teamId: string) => ({ PK: `COMP#${compId}`, SK: `LOCK#TEAM#${teamId}` }),
  /** Serie (heat) de una posta americana. */
  heat: (compId: string, heatId: string) => ({ PK: `COMP#${compId}`, SK: `HEAT#${heatId}` }),
  media: (compId: string, mediaId: string) => ({ PK: `COMP#${compId}`, SK: `MEDIA#${mediaId}` }),
  /** Una reacción por persona y archivo. El prefijo no choca con MEDIA#. */
  mediaReaction: (compId: string, mediaId: string, sub: string) => ({
    PK: `COMP#${compId}`,
    SK: `MEDIAREACT#${mediaId}#${sub}`,
  }),
  mediaReactionPrefix: (mediaId: string) => `MEDIAREACT#${mediaId}#`,
  /** Aprobación del organizador para un cronometrista (por competencia y sesión). */
  timekeeperApproval: (compId: string, sessionId: string) => ({
    PK: `COMP#${compId}`,
    SK: `TKAPPROVAL#${sessionId}`,
  }),
  /** Conexión WebSocket abierta de un cliente de la competencia. */
  wsConnection: (compId: string, connectionId: string) => ({ PK: `COMP#${compId}`, SK: `WS#${connectionId}` }),
  /** Búsqueda connectionId -> competencia (para limpiar al desconectar). */
  wsConnectionLookup: (connectionId: string) => ({ PK: `WSCONN#${connectionId}`, SK: 'LOOKUP' }),
  /** Ticket de un solo uso para abrir el WebSocket sin dejar el token en la URL. */
  wsTicket: (ticket: string) => ({ PK: `WSTICKET#${ticket}`, SK: 'TICKET' }),
  swimmerProfile: (dni: string) => ({ PK: `SWIMMER#${dni}`, SK: 'PROFILE' }),
  /** Cuenta de competidor (sub de Cognito) vinculada a un DNI. */
  account: (sub: string) => ({ PK: `ACCOUNT#${sub}`, SK: 'LINK' }),
  /** Última vez que el competidor abrió la galería de esa competencia. */
  gallerySeen: (sub: string, competitionId: string) => ({ PK: `ACCOUNT#${sub}`, SK: `GALLERYSEEN#${competitionId}` }),
  /** Cuenta que ya tomó ese DNI (garantiza una sola cuenta por DNI). */
  swimmerAccount: (dni: string) => ({ PK: `SWIMMER#${dni}`, SK: 'ACCOUNT' }),
  /** Búsqueda código de ingreso -> competencia. */
  timekeeperCodeLookup: (code: string) => ({ PK: `TKCODE#${code}`, SK: 'LOOKUP' }),
  /** Intentos fallidos de ingreso por IP (limita la fuerza bruta). */
  loginAttempts: (ip: string) => ({ PK: `TKLOGIN#${ip}`, SK: 'ATTEMPTS' }),
  /** Intentos fallidos de vincular un DNI por cuenta (evita adivinar fechas de nacimiento). */
  linkAttempts: (sub: string) => ({ PK: `LINKTRY#${sub}`, SK: 'ATTEMPTS' }),
};

/** Particiones del índice GSI1. */
export const gsi = {
  competitions: 'COMPETITIONS',
  swimmers: 'SWIMMERS',
  teamResults: 'TEAM_RESULTS',
  swimmerPartition: (dni: string) => `SWIMMER#${dni}`,
};

/** Prefijos de SK usados para consultas. */
export const prefixes = {
  registration: 'REG#',
  team: 'TEAM#',
  result: 'RES#',
  individualResult: 'RES#IND#',
  teamResult: 'RES#TEAM#',
  lock: 'LOCK#TEAM#',
  heat: 'HEAT#',
  media: 'MEDIA#',
  mediaReaction: 'MEDIAREACT#',
  wsConnection: 'WS#',
  timekeeperApproval: 'TKAPPROVAL#',
  gsiRegistration: 'REG#',
  gsiResult: 'RES#',
};

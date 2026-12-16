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
  swimmerProfile: (dni: string) => ({ PK: `SWIMMER#${dni}`, SK: 'PROFILE' }),
  /** Búsqueda código de ingreso -> competencia. */
  timekeeperCodeLookup: (code: string) => ({ PK: `TKCODE#${code}`, SK: 'LOOKUP' }),
  /** Intentos fallidos de ingreso por IP (limita la fuerza bruta). */
  loginAttempts: (ip: string) => ({ PK: `TKLOGIN#${ip}`, SK: 'ATTEMPTS' }),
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
  gsiRegistration: 'REG#',
  gsiResult: 'RES#',
};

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
  swimmerProfile: (dni: string) => ({ PK: `SWIMMER#${dni}`, SK: 'PROFILE' }),
  teacher: (id: string) => ({ PK: `TEACHER#${id}`, SK: 'PROFILE' }),
  teacherEmailLookup: (email: string) => ({ PK: `TEACHER_EMAIL#${email}`, SK: 'LOOKUP' }),
  teacherLoginCode: (id: string) => ({ PK: `TEACHER#${id}`, SK: 'LOGINCODE' }),
};

/** Particiones del índice GSI1. */
export const gsi = {
  competitions: 'COMPETITIONS',
  teachers: 'TEACHERS',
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
  gsiRegistration: 'REG#',
  gsiResult: 'RES#',
};

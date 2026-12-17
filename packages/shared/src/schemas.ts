import { z } from 'zod';
import { isIsoDate } from './age.js';
import { parseSwimTime } from './time.js';
import { formatTeamAgeRange } from './categories.js';
import { normalizeTimekeeperCode } from './timekeeperCode.js';
import { MAX_LANES } from './heats.js';

const isoDate = z.string().refine(isIsoDate, 'Fecha inválida (formato AAAA-MM-DD)');

/** Milisegundos: redondea los decimales (relojes sincronizados con el servidor) en vez de rechazarlos. */
const millis = (max: number) =>
  z
    .number()
    .finite()
    .transform((v) => Math.round(v))
    .pipe(z.number().int().min(0).max(max));

/** Normaliza el DNI quitando puntos y espacios ("35.123.456" -> "35123456"). */
export const dniSchema = z
  .string()
  .transform((v) => v.replace(/[\s.]/g, ''))
  .refine((v) => /^\d{7,8}$/.test(v), 'DNI inválido (7 u 8 dígitos)');

const optionalSwimTime = z
  .string()
  .optional()
  .nullable()
  .transform((v) => (v ? v.trim() : ''))
  .refine((v) => v === '' || parseSwimTime(v) !== null, 'Tiempo inválido (ej. 28.45 o 1:05.20)');

export const legDistanceSchema = z.union([z.literal(50), z.literal(100)]);

export const ageCategorySchema = z
  .object({
    id: z.string().min(1).max(40),
    name: z.string().min(1).max(60),
    minAge: z.number().int().min(0).max(120),
    maxAge: z.number().int().min(0).max(200),
  })
  .refine((c) => c.minAge <= c.maxAge, 'La edad mínima no puede superar la máxima');

/**
 * Categoría de posta: solo se cargan los límites de la suma de edades.
 * El nombre se deriva del rango (ver formatTeamAgeRange) y se ignora si viene en el body.
 */
export const teamAgeCategorySchema = z
  .object({
    id: z.string().min(1).max(40),
    name: z.string().max(60).optional(),
    minSumAge: z.number().int().min(0).max(2000),
    maxSumAge: z.number().int().min(0).max(2000),
  })
  .refine((c) => c.minSumAge <= c.maxSumAge, 'La suma mínima no puede superar la máxima')
  .transform((c) => ({
    id: c.id,
    minSumAge: c.minSumAge,
    maxSumAge: c.maxSumAge,
    name: formatTeamAgeRange(c),
  }));

export const competitionEventSchema = z.object({
  id: z.string().min(1).max(40),
  name: z.string().min(1).max(80),
  kind: z.enum(['INDIVIDUAL', 'POSTA']),
  distanceMeters: z.number().int().min(25).max(1500),
  teamSize: z.number().int().min(2).max(10).optional(),
});

export const competitionInputSchema = z
  .object({
    name: z.string().trim().min(3).max(120),
    type: z.enum(['POSTA_AMERICANA', 'INDIVIDUAL_Y_POSTAS']),
    status: z.enum(['OPEN', 'CLOSED', 'FINISHED']).default('OPEN'),
    date: isoDate,
    registrationDeadline: isoDate,
    location: z.string().trim().max(160).default('Piletas Pacífico (Muñiz)'),
    description: z.string().max(4000).default(''),
    posterHtml: z.string().max(200_000).default(''),
    ageCalculationMode: z.enum(['COMPETITION_YEAR', 'EXACT_DATE']).default('COMPETITION_YEAR'),
    individualSplitByGender: z.boolean().default(true),
    individualAgeCategories: z.array(ageCategorySchema).max(30).default([]),
    teamGenderMode: z.enum(['NONE', 'SPLIT']).default('NONE'),
    teamSize: z.number().int().min(2).max(10).default(5),
    teamAgeCategories: z.array(teamAgeCategorySchema).max(30).default([]),
    postaDurationMinutes: z.number().int().min(1).max(240).default(30),
    postaDefaultLegMeters: legDistanceSchema.default(50),
    events: z.array(competitionEventSchema).max(40).default([]),
    /** Pileta de terceros: posta americana sin series ni carriles. */
    external: z.boolean().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.external && value.type !== 'POSTA_AMERICANA') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Una competencia externa es siempre posta americana',
        path: ['external'],
      });
    }
    if (value.type === 'INDIVIDUAL_Y_POSTAS' && value.events.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Agregá al menos una prueba (individual o posta)',
        path: ['events'],
      });
    }
    const ids = new Set<string>();
    for (const event of value.events) {
      if (ids.has(event.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Prueba duplicada: ${event.id}`,
          path: ['events'],
        });
      }
      ids.add(event.id);
    }
    const ageRanges = value.individualAgeCategories;
    for (let i = 0; i < ageRanges.length; i++) {
      for (let j = i + 1; j < ageRanges.length; j++) {
        const a = ageRanges[i];
        const b = ageRanges[j];
        if (a.minAge <= b.maxAge && b.minAge <= a.maxAge) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Las categorías "${a.name}" y "${b.name}" se superponen`,
            path: ['individualAgeCategories'],
          });
        }
      }
    }
  });

export type CompetitionInput = z.infer<typeof competitionInputSchema>;

export const registrationInputSchema = z
  .object({
    dni: dniSchema,
    firstName: z.string().trim().min(2).max(60),
    lastName: z.string().trim().min(2).max(60),
    gender: z.enum(['M', 'F']),
    birthDate: isoDate,
    whatsapp: z.string().trim().max(40).default(''),
    trainingSchedule: z.string().trim().max(300).default(''),
    time50mFreeTime: optionalSwimTime,
    selectedEventIds: z.array(z.string().min(1)).max(40).default([]),
    paid: z.boolean().optional(),
  })
  .refine((v) => v.birthDate <= new Date().toISOString().slice(0, 10), {
    message: 'La fecha de nacimiento no puede ser futura',
    path: ['birthDate'],
  })
  .refine((v) => v.birthDate >= '1920-01-01', {
    message: 'Revisá la fecha de nacimiento',
    path: ['birthDate'],
  });

export type RegistrationInput = z.infer<typeof registrationInputSchema>;

/** Padrón global de nadadores (alta/edición desde la sección Nadadores). */
export const swimmerProfileInputSchema = z.object({
  dni: dniSchema,
  firstName: z.string().trim().min(2).max(60),
  lastName: z.string().trim().min(2).max(60),
  gender: z.enum(['M', 'F']),
  birthDate: isoDate,
  whatsapp: z.string().trim().max(40).default(''),
  trainingSchedule: z.string().trim().max(300).default(''),
  time50mFreeTime: optionalSwimTime,
});

export type SwimmerProfileInput = z.infer<typeof swimmerProfileInputSchema>;

export const teamInputSchema = z.object({
  name: z.string().trim().max(60).optional(),
  eventId: z.string().min(1).max(40),
  members: z
    .array(
      z.object({
        dni: dniSchema,
        legMeters: legDistanceSchema.optional(),
      }),
    )
    .min(1)
    .max(12),
});

export type TeamInput = z.infer<typeof teamInputSchema>;

export const teamOrderSchema = z.object({
  dnis: z.array(dniSchema).min(1).max(12),
});

export const legSchema = z.object({
  legNumber: z.number().int().min(1).max(500),
  swimmerDni: dniSchema,
  distanceMeters: z.number().int().min(25).max(1500),
  timeMs: millis(60 * 60 * 1000 * 4),
});

export const legsPayloadSchema = z.object({
  legs: z.array(legSchema).max(500),
  extraMeters: z.number().int().min(0).max(1500).default(0),
  status: z.enum(['OK', 'DNS', 'DSQ']).default('OK'),
  finishTimeMs: millis(60 * 60 * 1000 * 4).nullable().optional(),
});

export type LegsPayload = z.infer<typeof legsPayloadSchema>;

export const individualResultsSchema = z.object({
  results: z
    .array(
      z.object({
        eventId: z.string().min(1).max(40),
        dni: dniSchema,
        status: z.enum(['OK', 'DNS', 'DSQ']),
        timeMs: z.number().int().min(0).max(60 * 60 * 1000 * 4).nullable(),
      }),
    )
    .max(500),
});

/** Ingreso de cronometristas: código de la competencia + nombre y apellido. */
export const timekeeperLoginSchema = z.object({
  code: z
    .string()
    .transform((v) => normalizeTimekeeperCode(v))
    .refine((v) => v.length >= 5, 'Ingresá el código de la competencia'),
  firstName: z.string().trim().min(2, 'Ingresá tu nombre').max(60),
  lastName: z.string().trim().min(2, 'Ingresá tu apellido').max(60),
});

export type TimekeeperLoginInput = z.infer<typeof timekeeperLoginSchema>;

/** Carriles (equipos) que el organizador le asigna a un cronometrista. */
export const timekeeperTeamsSchema = z.object({
  teamIds: z.array(z.string().min(1).max(60)).max(60),
});

/** Pedido de reserva de un equipo; `force` toma el control si ya lo tiene otra persona. */
export const claimSchema = z.object({
  force: z.boolean().optional(),
});

/** Latido del cronometrista: renueva la reserva y publica el estado en vivo. */
export const liveStateSchema = z.object({
  postaElapsedMs: millis(24 * 60 * 60 * 1000).nullable().default(null),
  legElapsedMs: millis(24 * 60 * 60 * 1000).nullable().default(null),
  closed: z.boolean().default(false),
});

/* ------------------------- Series (posta americana) ------------------------- */

const heatLaneSchema = z.object({
  teamId: z.string().min(1).max(60),
  lane: z.number().int().min(1).max(MAX_LANES).nullable().default(null),
});

const startTimeSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Horario inválido (HH:MM)')
  .nullable()
  .optional();

export const heatInputSchema = z.object({
  id: z.string().min(1).max(60).optional(),
  name: z.string().trim().max(60).optional(),
  startTime: startTimeSchema,
  lanes: z.array(heatLaneSchema).max(MAX_LANES),
});

/** Reemplaza la cantidad de carriles y las series pendientes. */
export const scheduleInputSchema = z.object({
  laneCount: z.number().int().min(1).max(MAX_LANES),
  heats: z.array(heatInputSchema).max(100),
});

export type ScheduleInput = z.infer<typeof scheduleInputSchema>;

/** Cambio rápido de carriles de una serie pendiente (sorteo minutos antes de largar). */
export const heatLanesSchema = z.object({
  lanes: z.array(heatLaneSchema).min(1).max(MAX_LANES),
});

/** Pasa un equipo a otra serie pendiente (o lo saca de la programación con `heatId: null`). */
export const moveTeamSchema = z.object({
  teamId: z.string().min(1).max(60),
  heatId: z.string().min(1).max(60).nullable(),
  lane: z.number().int().min(1).max(MAX_LANES).nullable().optional(),
});

export const heatStartSchema = z.object({
  /** Confirma largar aunque ya haya otra serie corriendo. */
  force: z.boolean().optional(),
  /** Confirma borrar pasadas ya cargadas de los equipos de la serie antes de largar. */
  clearResults: z.boolean().optional(),
});

export const teamPositionSchema = z.object({
  position: z.number().int().min(1).max(200).nullable(),
});

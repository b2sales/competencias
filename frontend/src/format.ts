import type { CompetitionStatus, CompetitionType, TeamGenderCategory, ResultStatus } from '@competencias/shared';

export function formatDate(iso: string | undefined | null): string {
  if (!iso) return '—';
  const [y, m, d] = iso.split('-');
  return d && m && y ? `${d}/${m}/${y}` : iso;
}

export function typeLabel(type: CompetitionType, external?: boolean): string {
  if (type === 'POSTA_AMERICANA') return external ? 'Posta americana · Externa' : 'Posta americana';
  return 'Individuales + postas';
}

export function statusLabel(status: CompetitionStatus): string {
  switch (status) {
    case 'OPEN':
      return 'Inscripción abierta';
    case 'CLOSED':
      return 'Inscripción cerrada';
    default:
      return 'Finalizada';
  }
}

export function genderCategoryLabel(category: TeamGenderCategory | string): string {
  switch (category) {
    case 'MASCULINA':
      return 'Masculina';
    case 'FEMENINA':
      return 'Femenina';
    case 'MIXTA':
      return 'Mixta';
    default:
      return 'Única';
  }
}

export function resultStatusLabel(status: ResultStatus): string {
  return status === 'OK' ? 'OK' : status === 'DNS' ? 'No largó (DNS)' : 'Descalificado (DSQ)';
}

export function genderLabel(gender: 'M' | 'F'): string {
  return gender === 'F' ? 'Femenino' : 'Masculino';
}

/** Nombre de una serie para mostrar: el que le puso el organizador, o "Serie 2 · 10:30". */
export function heatTitle(
  heat: { name?: string | null; startTime: string | null },
  index: number,
): string {
  return heat.name || (heat.startTime ? `Serie ${index + 1} · ${heat.startTime}` : `Serie ${index + 1}`);
}

export function formatMeters(meters: number | null | undefined): string {
  return meters === null || meters === undefined ? '—' : `${meters.toLocaleString('es-AR')} m`;
}

export function ordinal(position: number | null | undefined): string {
  if (!position) return '—';
  return `${position}°`;
}

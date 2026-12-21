/** Reglas de la galería de fotos y videos de una competencia. */

export const MEDIA_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic'] as const;
export const MEDIA_VIDEO_TYPES = ['video/mp4', 'video/quicktime'] as const;
export const MEDIA_MAX_IMAGE_BYTES = 20 * 1024 * 1024;
export const MEDIA_MAX_VIDEO_BYTES = 200 * 1024 * 1024;
export const MEDIA_MAX_FILES = 100;

export type MediaKind = 'image' | 'video';

export function mediaKindOf(contentType: string): MediaKind | null {
  if ((MEDIA_IMAGE_TYPES as readonly string[]).includes(contentType)) return 'image';
  if ((MEDIA_VIDEO_TYPES as readonly string[]).includes(contentType)) return 'video';
  return null;
}

export function mediaMaxBytes(kind: MediaKind): number {
  return kind === 'image' ? MEDIA_MAX_IMAGE_BYTES : MEDIA_MAX_VIDEO_BYTES;
}

/** Mensaje de error si el archivo no se puede subir; null si está bien. */
export function mediaUploadError(contentType: string, sizeBytes: number, existingCount: number): string | null {
  const kind = mediaKindOf(contentType);
  if (!kind) return 'Solo se pueden subir fotos (JPG, PNG, WEBP, HEIC) o videos (MP4, MOV).';
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) return 'El archivo está vacío.';
  const max = mediaMaxBytes(kind);
  if (sizeBytes > max) {
    return kind === 'image' ? 'La foto supera los 20 MB.' : 'El video supera los 200 MB.';
  }
  if (existingCount >= MEDIA_MAX_FILES) return `Esta competencia ya tiene ${MEDIA_MAX_FILES} archivos.`;
  return null;
}

/** El organizador borra cualquiera; el competidor solo lo que subió. */
export function canDeleteMedia(input: { organizer: boolean; uploaderSub: string; actorSub: string | null }): boolean {
  if (input.organizer) return true;
  return Boolean(input.actorSub) && input.uploaderSub === input.actorSub;
}

/** Fila corta de reacciones, al estilo WhatsApp. */
export const MEDIA_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;
export type MediaReactionEmoji = (typeof MEDIA_REACTIONS)[number];

export function isMediaReaction(emoji: string): emoji is MediaReactionEmoji {
  return (MEDIA_REACTIONS as readonly string[]).includes(emoji);
}

/**
 * Un emoji por persona: el mismo lo saca, otro lo reemplaza.
 * `null` significa quitar la reacción.
 */
export function nextMediaReaction(current: string | null, chosen: string): string | null {
  if (!isMediaReaction(chosen)) return current;
  return current === chosen ? null : chosen;
}

export interface MediaReactionInput {
  emoji: string;
  name: string;
  mine: boolean;
}

export interface MediaReactionGroup {
  emoji: string;
  count: number;
  mine: boolean;
  names: string[];
}

/** Agrupa reacciones por emoji, en el orden de la fila, con los nombres ordenados. */
export function groupMediaReactions(reactions: MediaReactionInput[]): MediaReactionGroup[] {
  const groups = new Map<string, MediaReactionGroup>();
  for (const reaction of reactions) {
    if (!isMediaReaction(reaction.emoji)) continue;
    const group = groups.get(reaction.emoji) ?? { emoji: reaction.emoji, count: 0, mine: false, names: [] };
    group.count += 1;
    group.mine = group.mine || reaction.mine;
    group.names.push(reaction.name);
    groups.set(reaction.emoji, group);
  }
  return MEDIA_REACTIONS.flatMap((emoji) => {
    const group = groups.get(emoji);
    if (!group) return [];
    return [{ ...group, names: [...group.names].sort((a, b) => a.localeCompare(b, 'es')) }];
  });
}

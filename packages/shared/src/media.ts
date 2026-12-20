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

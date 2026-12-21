import { randomUUID } from 'node:crypto';
import {
  canDeleteMedia,
  groupMediaReactions,
  isMediaReaction,
  mediaKindOf,
  mediaUploadError,
  nextMediaReaction,
  type MediaReactionGroup,
} from '@competencias/shared';
import { type Ctx } from './context.js';
import { deleteItem, deleteKeys, getItem, putItem, queryPartition, updateFields } from '../db.js';
import { keys, prefixes } from '../keys.js';
import { loadCompetition } from '../domain.js';
import { isOrganizer } from '../groups.js';
import { badRequest, forbidden, notFound, ok, noContent } from '../http.js';
import {
  deleteMediaObject,
  getMediaBytes,
  headMedia,
  presignDownload,
  presignThumb,
  presignUpload,
  presignView,
  putMediaThumb,
} from '../mediaStore.js';
import { buildMediaThumbnail } from '../mediaThumb.js';

export interface MediaItem {
  mediaId: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  uploaderSub: string;
  uploaderName: string;
  status: 'PENDING' | 'READY';
  createdAt: string;
  hasThumb: boolean;
  thumbStatus: string | null;
}

/** Miniaturas que se generan de a pocas al listar fotos que ya estaban subidas. */
const THUMBS_PER_LIST = 3;

async function requireMediaAccess(ctx: Ctx, competitionId: string): Promise<{ sub: string; name: string; organizer: boolean }> {
  await loadCompetition(competitionId);
  const sub = ctx.claims?.sub;
  if (!sub) throw forbidden('Iniciá sesión');
  if (isOrganizer(ctx.claims)) {
    return { sub, name: (ctx.claims?.email as string | undefined) ?? 'Organizador', organizer: true };
  }
  const account = await getItem(keys.account(sub).PK, keys.account(sub).SK);
  if (!account) throw forbidden('Tu cuenta todavía no está vinculada a un DNI');
  const registration = await getItem(keys.registration(competitionId, account.dni as string).PK, keys.registration(competitionId, account.dni as string).SK);
  if (!registration) throw forbidden('No estás inscripto en esa competencia');
  const profile = await getItem(keys.swimmerProfile(account.dni as string).PK, keys.swimmerProfile(account.dni as string).SK);
  const name = profile ? `${profile.firstName} ${profile.lastName}` : 'Competidor';
  return { sub, name, organizer: false };
}

async function listItems(competitionId: string): Promise<MediaItem[]> {
  const items = await queryPartition(keys.competitionPrefix(competitionId), prefixes.media);
  return items.map((item) => ({
    mediaId: String(item.SK).replace(prefixes.media, ''),
    fileName: item.fileName as string,
    contentType: item.contentType as string,
    sizeBytes: item.sizeBytes as number,
    uploaderSub: item.uploaderSub as string,
    uploaderName: item.uploaderName as string,
    status: (item.status as MediaItem['status']) ?? 'READY',
    createdAt: item.createdAt as string,
    hasThumb: Boolean(item.hasThumb),
    thumbStatus: (item.thumbStatus as string | undefined) ?? null,
  }));
}

export async function listReadyMedia(competitionId: string): Promise<MediaItem[]> {
  return (await listItems(competitionId)).filter((item) => item.status === 'READY');
}

/** Genera y guarda la miniatura. Si el formato no se puede leer, no se reintenta en cada listado. */
export async function ensureMediaThumbnail(competitionId: string, item: MediaItem): Promise<boolean> {
  if (item.hasThumb) return true;
  if (item.thumbStatus === 'FAILED') return false;
  if (mediaKindOf(item.contentType) !== 'image') return false;
  const bytes = await getMediaBytes(competitionId, item.mediaId);
  if (!bytes) return false;
  const thumb = await buildMediaThumbnail(bytes, item.contentType);
  const key = keys.media(competitionId, item.mediaId);
  if (!thumb) {
    await updateFields(key.PK, key.SK, { thumbStatus: 'FAILED' });
    item.thumbStatus = 'FAILED';
    return false;
  }
  await putMediaThumb(competitionId, item.mediaId, thumb);
  await updateFields(key.PK, key.SK, { hasThumb: true, thumbStatus: 'READY' });
  item.hasThumb = true;
  item.thumbStatus = 'READY';
  return true;
}

async function fillMissingThumbs(competitionId: string, items: MediaItem[], limit: number): Promise<void> {
  let generated = 0;
  for (const item of items) {
    if (generated >= limit) break;
    if (item.hasThumb || item.thumbStatus === 'FAILED' || mediaKindOf(item.contentType) !== 'image') continue;
    generated += 1;
    try {
      await ensureMediaThumbnail(competitionId, item);
    } catch (error) {
      console.warn(JSON.stringify({ thumb: 'error', mediaId: item.mediaId, message: error instanceof Error ? error.message : 'error' }));
    }
  }
}

function reactionMediaId(sk: string): string | null {
  if (!sk.startsWith(prefixes.mediaReaction)) return null;
  const rest = sk.slice(prefixes.mediaReaction.length);
  const split = rest.indexOf('#');
  if (split <= 0) return null;
  return rest.slice(0, split);
}

async function reactionsByMedia(competitionId: string, viewerSub: string): Promise<Map<string, MediaReactionGroup[]>> {
  const items = await queryPartition(keys.competitionPrefix(competitionId), prefixes.mediaReaction);
  const grouped = new Map<string, { emoji: string; name: string; mine: boolean }[]>();
  for (const item of items) {
    const mediaId = reactionMediaId(String(item.SK));
    if (!mediaId) continue;
    const sub = String(item.SK).slice(prefixes.mediaReaction.length + mediaId.length + 1);
    const list = grouped.get(mediaId) ?? [];
    list.push({
      emoji: String(item.emoji ?? ''),
      name: String(item.name ?? ''),
      mine: sub === viewerSub,
    });
    grouped.set(mediaId, list);
  }
  const result = new Map<string, MediaReactionGroup[]>();
  for (const [mediaId, reactions] of grouped) result.set(mediaId, groupMediaReactions(reactions));
  return result;
}

async function deleteMediaReactions(competitionId: string, mediaId: string): Promise<void> {
  const items = await queryPartition(keys.competitionPrefix(competitionId), keys.mediaReactionPrefix(mediaId));
  await deleteKeys(items.map((item) => ({ PK: item.PK, SK: item.SK })));
}

export async function listMedia(ctx: Ctx) {
  const actor = await requireMediaAccess(ctx, ctx.params.id);
  const ready = (await listReadyMedia(ctx.params.id)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  await fillMissingThumbs(ctx.params.id, ready, THUMBS_PER_LIST);
  const reactions = await reactionsByMedia(ctx.params.id, actor.sub);
  const media = await Promise.all(
    ready.map(async (m) => ({
      mediaId: m.mediaId,
      fileName: m.fileName,
      contentType: m.contentType,
      kind: mediaKindOf(m.contentType),
      sizeBytes: m.sizeBytes,
      uploaderName: m.uploaderName,
      createdAt: m.createdAt,
      mine: m.uploaderSub === actor.sub,
      canDelete: canDeleteMedia({ organizer: actor.organizer, uploaderSub: m.uploaderSub, actorSub: actor.sub }),
      viewUrl: await presignView(ctx.params.id, m.mediaId),
      downloadUrl: await presignDownload(ctx.params.id, m.mediaId, m.fileName),
      thumbUrl: m.hasThumb ? await presignThumb(ctx.params.id, m.mediaId) : null,
      thumbPending: mediaKindOf(m.contentType) === 'image' && !m.hasThumb && m.thumbStatus !== 'FAILED',
      reactions: reactions.get(m.mediaId) ?? [],
    })),
  );
  return ok({ media });
}

export async function startMediaUpload(ctx: Ctx) {
  const actor = await requireMediaAccess(ctx, ctx.params.id);
  const body = (ctx.body ?? {}) as { fileName?: string; contentType?: string; sizeBytes?: number };
  const fileName = String(body.fileName ?? 'archivo').slice(0, 180);
  const contentType = String(body.contentType ?? '');
  const sizeBytes = Number(body.sizeBytes);
  const existing = await listItems(ctx.params.id);
  const error = mediaUploadError(contentType, sizeBytes, existing.filter((m) => m.status === 'READY').length);
  if (error) throw badRequest(error);

  const mediaId = randomUUID();
  const k = keys.media(ctx.params.id, mediaId);
  await putItem({
    ...k,
    entityType: 'MEDIA',
    fileName,
    contentType,
    sizeBytes,
    uploaderSub: actor.sub,
    uploaderName: actor.name,
    status: 'PENDING',
    createdAt: new Date().toISOString(),
  });
  return ok({ mediaId, uploadUrl: await presignUpload(ctx.params.id, mediaId, contentType) }, 201);
}

export async function completeMediaUpload(ctx: Ctx) {
  const actor = await requireMediaAccess(ctx, ctx.params.id);
  const k = keys.media(ctx.params.id, ctx.params.mediaId);
  const item = await getItem(k.PK, k.SK);
  if (!item) throw notFound('No encontramos esa subida');
  if (item.uploaderSub !== actor.sub && !actor.organizer) throw forbidden('Esa subida no es tuya');
  const head = await headMedia(ctx.params.id, ctx.params.mediaId);
  if (!head) throw badRequest('El archivo no llegó. Probá subirlo de nuevo.');
  const error = mediaUploadError(item.contentType as string, head.size, 0);
  if (error) {
    await deleteMediaObject(ctx.params.id, ctx.params.mediaId);
    await deleteItem(k.PK, k.SK);
    throw badRequest(error);
  }
  await putItem({ ...item, status: 'READY', sizeBytes: head.size });
  if (mediaKindOf(item.contentType as string) === 'image') {
    try {
      await ensureMediaThumbnail(ctx.params.id, {
        mediaId: ctx.params.mediaId,
        fileName: item.fileName as string,
        contentType: item.contentType as string,
        sizeBytes: head.size,
        uploaderSub: item.uploaderSub as string,
        uploaderName: item.uploaderName as string,
        status: 'READY',
        createdAt: item.createdAt as string,
        hasThumb: false,
        thumbStatus: null,
      });
    } catch (error) {
      // La foto ya quedó guardada: la miniatura se reintenta al listar la galería.
      console.warn(JSON.stringify({ thumb: 'complete-failed', mediaId: ctx.params.mediaId, message: error instanceof Error ? error.message : 'error' }));
    }
  }
  return ok({ mediaId: ctx.params.mediaId });
}

export async function deleteMedia(ctx: Ctx) {
  const actor = await requireMediaAccess(ctx, ctx.params.id);
  const k = keys.media(ctx.params.id, ctx.params.mediaId);
  const item = await getItem(k.PK, k.SK);
  if (!item) throw notFound('El archivo no existe');
  if (!canDeleteMedia({ organizer: actor.organizer, uploaderSub: item.uploaderSub as string, actorSub: actor.sub })) {
    throw forbidden('Solo podés borrar lo que subiste vos');
  }
  await deleteMediaObject(ctx.params.id, ctx.params.mediaId);
  await deleteItem(k.PK, k.SK);
  await deleteMediaReactions(ctx.params.id, ctx.params.mediaId);
  return noContent();
}

export async function setMediaReaction(ctx: Ctx) {
  const actor = await requireMediaAccess(ctx, ctx.params.id);
  const mediaKey = keys.media(ctx.params.id, ctx.params.mediaId);
  const item = await getItem(mediaKey.PK, mediaKey.SK);
  if (!item || ((item.status as string | undefined) ?? 'READY') !== 'READY') throw notFound('El archivo no existe');

  const emoji = String((ctx.body as { emoji?: unknown } | null)?.emoji ?? '');
  if (!isMediaReaction(emoji)) throw badRequest('Ese emoji no está disponible');

  const reactionKey = keys.mediaReaction(ctx.params.id, ctx.params.mediaId, actor.sub);
  const existing = await getItem(reactionKey.PK, reactionKey.SK);
  const next = nextMediaReaction(existing ? String(existing.emoji ?? '') : null, emoji);
  if (next === null) {
    await deleteItem(reactionKey.PK, reactionKey.SK);
  } else {
    await putItem({
      ...reactionKey,
      entityType: 'MEDIAREACT',
      mediaId: ctx.params.mediaId,
      emoji: next,
      name: actor.name,
      createdAt: (existing?.createdAt as string | undefined) ?? new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  }

  const reactions = (await reactionsByMedia(ctx.params.id, actor.sub)).get(ctx.params.mediaId) ?? [];
  return ok({ reactions });
}

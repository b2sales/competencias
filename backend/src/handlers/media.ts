import { randomUUID } from 'node:crypto';
import { canDeleteMedia, mediaKindOf, mediaUploadError } from '@competencias/shared';
import { type Ctx } from './context.js';
import { deleteItem, getItem, putItem, queryPartition } from '../db.js';
import { keys, prefixes } from '../keys.js';
import { loadCompetition } from '../domain.js';
import { isOrganizer } from '../groups.js';
import { badRequest, forbidden, notFound, ok, noContent } from '../http.js';
import { deleteMediaObject, headMedia, presignDownload, presignUpload, presignView } from '../mediaStore.js';

interface MediaItem {
  mediaId: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  uploaderSub: string;
  uploaderName: string;
  status: 'PENDING' | 'READY';
  createdAt: string;
}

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
  }));
}

export async function listMedia(ctx: Ctx) {
  const actor = await requireMediaAccess(ctx, ctx.params.id);
  const ready = (await listItems(ctx.params.id)).filter((m) => m.status === 'READY');
  const media = await Promise.all(
    ready
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(async (m) => ({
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
  return noContent();
}

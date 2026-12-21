import { DeleteObjectsCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

// WHEN_REQUIRED: si no, el SDK firma un checksum vacío y el PUT del navegador falla.
const s3 = new S3Client({ requestChecksumCalculation: 'WHEN_REQUIRED' });

function bucket(): string {
  const name = process.env.MEDIA_BUCKET;
  if (!name) throw new Error('MEDIA_BUCKET no configurado');
  return name;
}

export function mediaObjectKey(competitionId: string, mediaId: string): string {
  return `competitions/${competitionId}/${mediaId}`;
}

export function mediaThumbKey(competitionId: string, mediaId: string): string {
  return `competitions/${competitionId}/${mediaId}.thumb.jpg`;
}

export async function presignUpload(competitionId: string, mediaId: string, contentType: string): Promise<string> {
  return getSignedUrl(
    s3,
    new PutObjectCommand({ Bucket: bucket(), Key: mediaObjectKey(competitionId, mediaId), ContentType: contentType }),
    { expiresIn: 15 * 60 },
  );
}

export async function presignDownload(competitionId: string, mediaId: string, fileName: string): Promise<string> {
  return getSignedUrl(
    s3,
    new GetObjectCommand({
      Bucket: bucket(),
      Key: mediaObjectKey(competitionId, mediaId),
      ResponseContentDisposition: `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    }),
    { expiresIn: 60 * 60 },
  );
}

export async function presignView(competitionId: string, mediaId: string): Promise<string> {
  return getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket(), Key: mediaObjectKey(competitionId, mediaId) }), {
    expiresIn: 60 * 60,
  });
}

export async function presignThumb(competitionId: string, mediaId: string): Promise<string> {
  return getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket(), Key: mediaThumbKey(competitionId, mediaId) }), {
    expiresIn: 60 * 60,
  });
}

export async function getMediaBytes(competitionId: string, mediaId: string): Promise<Buffer | null> {
  try {
    const result = await s3.send(new GetObjectCommand({ Bucket: bucket(), Key: mediaObjectKey(competitionId, mediaId) }));
    const bytes = await result.Body?.transformToByteArray();
    return bytes ? Buffer.from(bytes) : null;
  } catch (error) {
    if ((error as { name?: string }).name === 'NoSuchKey' || (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) {
      return null;
    }
    throw error;
  }
}

export async function putMediaThumb(competitionId: string, mediaId: string, body: Buffer): Promise<void> {
  await s3.send(
    new PutObjectCommand({
      Bucket: bucket(),
      Key: mediaThumbKey(competitionId, mediaId),
      Body: body,
      ContentType: 'image/jpeg',
    }),
  );
}

export async function headMedia(competitionId: string, mediaId: string): Promise<{ size: number; contentType: string } | null> {
  try {
    const result = await s3.send(new HeadObjectCommand({ Bucket: bucket(), Key: mediaObjectKey(competitionId, mediaId) }));
    return { size: result.ContentLength ?? 0, contentType: result.ContentType ?? '' };
  } catch (error) {
    if ((error as { name?: string }).name === 'NotFound' || (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) {
      return null;
    }
    throw error;
  }
}

export async function deleteMediaObject(competitionId: string, mediaId: string): Promise<void> {
  await s3.send(
    new DeleteObjectsCommand({
      Bucket: bucket(),
      Delete: { Objects: [{ Key: mediaObjectKey(competitionId, mediaId) }, { Key: mediaThumbKey(competitionId, mediaId) }] },
    }),
  );
}

/** Borra todos los archivos de una competencia. */
export async function deleteCompetitionMedia(competitionId: string): Promise<void> {
  if (!process.env.MEDIA_BUCKET) return;
  let token: string | undefined;
  do {
    const listed = await s3.send(
      new ListObjectsV2Command({ Bucket: bucket(), Prefix: `competitions/${competitionId}/`, ContinuationToken: token }),
    );
    const objects = (listed.Contents ?? []).map((o) => ({ Key: o.Key! }));
    if (objects.length > 0) {
      await s3.send(new DeleteObjectsCommand({ Bucket: bucket(), Delete: { Objects: objects } }));
    }
    token = listed.IsTruncated ? listed.NextContinuationToken : undefined;
  } while (token);
}

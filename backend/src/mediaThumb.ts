import convert from 'heic-convert';
import sharp from 'sharp';

const THUMB_EDGE = 480;
const THUMB_QUALITY = 62;

async function jpegThumb(input: Buffer): Promise<Buffer> {
  return sharp(input, { failOn: 'none' })
    .rotate()
    .resize({ width: THUMB_EDGE, height: THUMB_EDGE, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: THUMB_QUALITY })
    .toBuffer();
}

/** JPEG chico para la grilla. Null si el archivo no se puede decodificar. */
export async function buildMediaThumbnail(input: Buffer, contentType: string): Promise<Buffer | null> {
  try {
    return await jpegThumb(input);
  } catch (error) {
    if (contentType !== 'image/heic') {
      console.warn(JSON.stringify({ thumb: 'failed', contentType, message: error instanceof Error ? error.message : 'error' }));
      return null;
    }
  }
  try {
    const converted = await convert({ buffer: input, format: 'JPEG', quality: 0.8 });
    return await jpegThumb(Buffer.from(converted));
  } catch (error) {
    console.warn(JSON.stringify({ thumb: 'heic-failed', message: error instanceof Error ? error.message : 'error' }));
    return null;
  }
}

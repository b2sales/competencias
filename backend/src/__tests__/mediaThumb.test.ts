import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { buildMediaThumbnail } from '../mediaThumb.js';

describe('miniatura de la galería', () => {
  it('achica la foto a un JPEG de hasta 480 px', async () => {
    const original = await sharp({
      create: { width: 1200, height: 800, channels: 3, background: '#1f6fa3' },
    })
      .jpeg()
      .toBuffer();
    const thumb = await buildMediaThumbnail(original, 'image/jpeg');
    expect(thumb).not.toBeNull();
    const meta = await sharp(thumb!).metadata();
    expect(meta.format).toBe('jpeg');
    expect(meta.width).toBe(480);
    expect(meta.height).toBe(320);
    expect(thumb!.length).toBeLessThan(original.length);
  });
});

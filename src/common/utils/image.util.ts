import { BadRequestException } from '@nestjs/common';
import type { FilePart } from 'ai';
import sharp from 'sharp';
import type { ImageInput } from '../../ai/image-models.service.js';

/**
 * 64-bit difference hash as a bit string ('0'/'1'): near-identical posters differ by a few bits,
 * which pgvector's Hamming distance on a `bit(64)` column finds through an index.
 */
export async function differenceHash(image: Buffer): Promise<string> {
  const pixels = await sharp(image)
    .greyscale()
    .resize(9, 8, { fit: 'fill' })
    .raw()
    .toBuffer();
  let bits = '';
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++)
      bits += pixels[row * 9 + col] > pixels[row * 9 + col + 1] ? '1' : '0';
  }
  return bits;
}

export const toFilePart = (image: ImageInput): FilePart => ({
  type: 'file',
  data: image.data,
  mediaType: image.mediaType,
});

/** The part of a multer file this app reads (memory storage). */
export interface UploadedImage {
  buffer: Buffer;
  size: number;
}

const MEDIA_TYPES: Record<string, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};
export const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/** Reads the real format from the bytes (never the client's Content-Type); rejects anything but JPEG, PNG, WebP. */
export async function inspectImage(
  data: Buffer,
): Promise<ImageInput & { width: number; height: number }> {
  const { format, width, height } = await sharp(data)
    .metadata()
    .catch(() => ({ format: undefined, width: 0, height: 0 }));
  const mediaType = format && MEDIA_TYPES[format];
  if (!mediaType || !width || !height)
    throw new BadRequestException('Image must be a JPEG, PNG or WebP file');
  return { data, mediaType, width, height };
}

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

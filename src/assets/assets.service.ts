import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { StorageDisk } from '@nestjs/storage';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import type { ImageInput } from '../ai/image-models.service.js';
import {
  EXTENSIONS,
  inspectImage,
  type UploadedImage,
} from '../common/utils/image.util.js';
import type { Asset } from '../database/schema/assets.js';
import type { CreateAsset } from './assets.schemas.js';
import { AssetRepository } from './repository/asset.repository.js';

export interface LoadedAsset {
  id: string;
  kind: Asset['kind'];
  name: string;
  image: ImageInput;
  cutout: ImageInput | null;
}

const toAssetResponse = ({
  id,
  kind,
  name,
  authorization,
  cutoutKey,
  createdAt,
}: Asset) => ({
  id,
  kind,
  name,
  authorization,
  hasCutout: cutoutKey !== null,
  createdAt,
});

/** Asset prep: authorised leader photos (with optional cutouts), party logos and symbols. */
@Injectable()
export class AssetsService {
  constructor(
    private readonly assets: AssetRepository,
    private readonly disk: StorageDisk,
  ) {}

  async create(
    meta: CreateAsset,
    file: UploadedImage,
    cutoutFile?: UploadedImage,
  ) {
    if (cutoutFile && meta.kind !== 'leader')
      throw new BadRequestException('Only leader assets take a cutout');
    const image = await inspectImage(file.buffer);
    const cutout = cutoutFile && (await inspectImage(cutoutFile.buffer));
    if (
      cutout &&
      !(
        cutout.mediaType === 'image/png' &&
        (await sharp(cutout.data).metadata()).hasAlpha
      )
    ) {
      throw new UnprocessableEntityException(
        'Cutout must be a PNG with a transparent background',
      );
    }

    const id = randomUUID();
    const imageKey = `assets/${id}.${EXTENSIONS[image.mediaType]}`;
    const cutoutKey = cutout ? `assets/${id}-cutout.png` : null;
    await this.disk.put(imageKey, image.data, { contentType: image.mediaType });
    if (cutout && cutoutKey)
      await this.disk.put(cutoutKey, cutout.data, { contentType: 'image/png' });
    return toAssetResponse(
      await this.assets.create({ id, ...meta, imageKey, cutoutKey }),
    );
  }

  /** Every asset, newest first, for pickers such as the TUI's poster form. */
  async list() {
    return (await this.assets.list()).map(toAssetResponse);
  }

  async findOne(id: string) {
    const asset = await this.assets.findById(id);
    if (!asset) throw new NotFoundException('Asset not found');
    return toAssetResponse(asset);
  }

  /** Rejects ids that do not exist or are not of an allowed kind, before any work is queued. */
  async assertKinds(
    ids: string[],
    allowed: Asset['kind'][],
    field: string,
  ): Promise<void> {
    const valid = new Set(
      (await this.assets.findByIds(ids))
        .filter((asset) => allowed.includes(asset.kind))
        .map((asset) => asset.id),
    );
    const invalid = ids.filter((id) => !valid.has(id));
    if (invalid.length) {
      throw new UnprocessableEntityException(
        `${field} must be ${allowed.join(' or ')} assets; invalid: ${invalid.join(', ')}`,
      );
    }
  }

  /** Loads every requested asset with its image bytes, in the order asked; an unknown id is a 422. */
  async loadMany(ids: string[]): Promise<LoadedAsset[]> {
    const rows = new Map(
      (await this.assets.findByIds(ids)).map((asset) => [asset.id, asset]),
    );
    const missing = ids.filter((id) => !rows.has(id));
    if (missing.length)
      throw new UnprocessableEntityException(
        `Unknown asset ids: ${missing.join(', ')}`,
      );

    return Promise.all(
      ids.map(async (id) => {
        const asset = rows.get(id)!;
        const data = await this.disk.getBuffer(asset.imageKey);
        const cutout = asset.cutoutKey
          ? await this.disk.getBuffer(asset.cutoutKey)
          : null;
        return {
          id,
          kind: asset.kind,
          name: asset.name,
          image: await inspectImage(data),
          cutout: cutout && { data: cutout, mediaType: 'image/png' },
        };
      }),
    );
  }
}

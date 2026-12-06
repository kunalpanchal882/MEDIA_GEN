import { createHash } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ImageModelsService } from '../ai/image-models.service.js';
import { inspectImage } from '../common/utils/image.util.js';
import type { BackgroundHandling } from '../generated/prisma/client.js';
import { canonicalParty } from '../playground/affiliation.js';
import { maskOriginal } from '../playground/leaders.js';
import { FaceVerifierService } from '../posters/pipeline/face-verifier.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { MediaBucketService } from '../supabase/media-bucket.service.js';
import {
  clearEdgeShare,
  meanColour,
  mainColours,
  padForCutout,
  removePlainBackground,
  squareLeader,
  squareLogo,
} from './brand-images.js';
import { ASSET_SIZE, MAX_ASSETS_PER_BATCH } from './catalog.constants.js';
import { UploadBatchesService } from './upload-batches.service.js';
import type { IncomingFile } from './poster-catalog.service.js';

export type AssetKind = 'leader' | 'logo';

export type AssetResult =
  | { file: string; result: 'added'; id: string }
  | { file: string; result: 'duplicate'; id: string }
  | { file: string; result: 'failed' | 'rejected'; id?: string; error: string };

export interface AssetUpdate {
  party?: string;
  name?: string | null;
  rank?: number;
  active?: boolean;
  isDefault?: boolean;
}

/** A PNG counts as already cut out when this share of its edge is see-through. */
const CUTOUT_EDGE = 0.4;

const slug = (value: string) =>
  value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'party';

/**
 * The simple flow for party leaders and party logos (separate from poster extraction): each image is normalised to
 * one square transparent PNG (ASSET_SIZE), stored in the media bucket, and its metadata kept in its table.
 *
 * - Leader: background removed (a cut-out PNG is used as it is; a photo is cut out by the image model and the
 *   original pixels are kept under that mask, so the face is never redrawn), then framed head and shoulders with
 *   the face the same size and in the same place in every square.
 * - Logo: a plain background keyed out (kept if it is not plain), the empty margin trimmed, and the logo centred
 *   with the same padding in every square, keeping its shape.
 */
@Injectable()
export class BrandAssetsService {
  private readonly logger = new Logger(BrandAssetsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly media: MediaBucketService,
    private readonly images: ImageModelsService,
    private readonly faces: FaceVerifierService,
    private readonly batches: UploadBatchesService,
  ) {}

  async add(
    kind: AssetKind,
    input: { party: string; name?: string; rank?: number },
    files: IncomingFile[],
    batchId?: string,
  ): Promise<{ batchId: string; results: AssetResult[] }> {
    this.ready();
    const party = canonicalParty(input.party);
    if (!party) throw new BadRequestException('Party is required');
    if (!files.length) throw new BadRequestException('Add at least one image');
    if (files.length > MAX_ASSETS_PER_BATCH)
      throw new BadRequestException(
        `At most ${MAX_ASSETS_PER_BATCH} images at a time`,
      );
    // A name given for several files would name them all the same: it applies only to a single upload.
    const name = files.length === 1 ? input.name?.trim() || null : null;
    const batch = await this.batches.resolve(
      kind === 'leader' ? 'leaders' : 'logos',
      batchId,
      {
        label: `${party}: ${files.length} ${kind}${files.length === 1 ? '' : 's'}`,
        imageCount: files.length,
      },
    );
    const results: AssetResult[] = [];
    for (const file of files)
      results.push(
        kind === 'leader'
          ? await this.addLeader(party, name, input.rank, file, batch.id)
          : await this.addLogo(party, name, file, batch.id),
      );
    await this.batches.tally(batch.id, {
      accepted: results.filter(
        (r) => r.result === 'added' || r.result === 'failed',
      ).length,
      duplicate: results.filter((r) => r.result === 'duplicate').length,
      rejected: results.filter((r) => r.result === 'rejected').length,
    });
    return { batchId: batch.id, results };
  }

  private async addLeader(
    party: string,
    name: string | null,
    rank: number | undefined,
    file: IncomingFile,
    batchId: string,
  ): Promise<AssetResult> {
    const fileName = file.originalname || 'leader';
    const prepared = await this.prepare(fileName, file);
    if (!prepared.ok) return prepared.error;
    const { image, contentHash } = prepared;
    const existing = await this.prisma.partyLeader.findUnique({
      where: { contentHash },
    });
    if (existing?.status === 'done')
      return { file: fileName, result: 'duplicate', id: existing.id };

    const source = {
      batchId,
      party,
      name,
      rank: rank ?? 100,
      contentHash,
      sourceName: fileName,
      sourceMimeType: image.mediaType,
      sourceWidth: image.width,
      sourceHeight: image.height,
      sourceBytes: image.data.length,
      status: 'processing' as const,
      error: null,
    };
    const row = existing
      ? await this.prisma.partyLeader.update({
          where: { id: existing.id },
          data: source,
        })
      : await this.prisma.partyLeader.create({ data: source });
    // What the image model charged, kept even when a later step fails: the batch total is what was spent.
    let spent = 0;
    try {
      let cutout: Buffer;
      let background: BackgroundHandling;
      if ((await clearEdgeShare(image.data)) >= CUTOUT_EDGE) {
        cutout = image.data;
        background = 'transparent';
      } else {
        cutout = await this.cutOut(image.data, (cost) => (spent += cost ?? 0));
        background = 'removed';
      }
      const [face] = await this.faces.detect({
        data: cutout,
        mediaType: 'image/png',
      });
      if (!face) throw new Error('No face found in the leader image');
      const square = await squareLeader(cutout, face.bbox, ASSET_SIZE);
      const stored = await this.media.upload(
        `leaders/${slug(party)}/${row.id}.png`,
        square.image,
        'image/png',
      );
      const mean = await meanColour(square.image);
      await this.prisma.$transaction([
        this.prisma.partyLeader.update({
          where: { id: row.id },
          data: {
            mediaId: stored.id,
            mediaPath: stored.path,
            size: ASSET_SIZE,
            background,
            faceBox: square.faceBox,
            meanColour: mean,
            costUsd: spent || null,
            status: 'done',
            error: null,
          },
        }),
        ...(spent ? [this.batches.addCost(batchId, spent)] : []),
      ]);
      return { file: fileName, result: 'added', id: row.id };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Leader ${fileName} failed`, { error: message });
      await this.prisma.$transaction([
        this.prisma.partyLeader.update({
          where: { id: row.id },
          data: { status: 'failed', error: message, costUsd: spent || null },
        }),
        ...(spent ? [this.batches.addCost(batchId, spent)] : []),
      ]);
      return { file: fileName, result: 'failed', id: row.id, error: message };
    }
  }

  /** The photo cut out by the image model, then the original's own pixels kept under that mask. */
  private async cutOut(
    photo: Buffer,
    spend: (costUsd: number | null | undefined) => void,
  ): Promise<Buffer> {
    const padded = await padForCutout(photo);
    const paddedImage = { data: padded, mediaType: 'image/png' };
    const [[paddedFace], cut] = await Promise.all([
      this.faces.detect(paddedImage),
      this.images.cutout(paddedImage).then((made) => {
        spend(made.costUsd);
        return made;
      }),
    ]);
    if (!paddedFace) throw new Error('No face found in the leader photo');
    const [cutFace] = await this.faces.detect({
      data: cut.data,
      mediaType: 'image/png',
    });
    const masked = await maskOriginal(
      padded,
      paddedFace.bbox,
      cut.data,
      cutFace?.bbox ?? null,
    );
    if (!masked)
      throw new Error(
        'The background removal did not line up with the photo: try a PNG already cut out',
      );
    return masked;
  }

  private async addLogo(
    party: string,
    name: string | null,
    file: IncomingFile,
    batchId: string,
  ): Promise<AssetResult> {
    const fileName = file.originalname || 'logo';
    const prepared = await this.prepare(fileName, file);
    if (!prepared.ok) return prepared.error;
    const { image, contentHash } = prepared;
    const existing = await this.prisma.partyLogo.findUnique({
      where: { contentHash },
    });
    if (existing?.status === 'done')
      return { file: fileName, result: 'duplicate', id: existing.id };

    const source = {
      batchId,
      party,
      name,
      contentHash,
      sourceName: fileName,
      sourceMimeType: image.mediaType,
      sourceWidth: image.width,
      sourceHeight: image.height,
      sourceBytes: image.data.length,
      status: 'processing' as const,
      error: null,
    };
    const row = existing
      ? await this.prisma.partyLogo.update({
          where: { id: existing.id },
          data: source,
        })
      : await this.prisma.partyLogo.create({ data: source });
    try {
      let clean: Buffer = image.data;
      let background: BackgroundHandling = 'transparent';
      if ((await clearEdgeShare(image.data)) < CUTOUT_EDGE) {
        const keyed = await removePlainBackground(image.data);
        if (keyed) {
          clean = keyed;
          background = 'removed';
        } else background = 'kept';
      }
      const square = await squareLogo(clean, ASSET_SIZE);
      const stored = await this.media.upload(
        `logos/${slug(party)}/${row.id}.png`,
        square.image,
        'image/png',
      );
      // The party's first logo becomes its default.
      const hasDefault = await this.prisma.partyLogo.count({
        where: { party, isDefault: true, status: 'done', id: { not: row.id } },
      });
      await this.prisma.partyLogo.update({
        where: { id: row.id },
        data: {
          mediaId: stored.id,
          mediaPath: stored.path,
          size: ASSET_SIZE,
          background,
          aspect: square.aspect,
          contentBox: square.contentBox,
          colours: await mainColours(square.image),
          isDefault: hasDefault === 0,
          status: 'done',
          error: null,
        },
      });
      return { file: fileName, result: 'added', id: row.id };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Logo ${fileName} failed`, { error: message });
      await this.prisma.partyLogo.update({
        where: { id: row.id },
        data: { status: 'failed', error: message },
      });
      return { file: fileName, result: 'failed', id: row.id, error: message };
    }
  }

  private async prepare(fileName: string, file: IncomingFile) {
    try {
      const image = await inspectImage(file.buffer);
      return {
        ok: true as const,
        image,
        contentHash: createHash('sha256').update(image.data).digest('hex'),
      };
    } catch (error) {
      return {
        ok: false as const,
        error: {
          file: fileName,
          result: 'rejected' as const,
          error: error instanceof Error ? error.message : String(error),
        },
      };
    }
  }

  async list(
    kind: AssetKind,
    filter: { party?: string; includeInactive?: boolean },
  ) {
    this.ready();
    const party = filter.party
      ? (canonicalParty(filter.party) ?? filter.party)
      : undefined;
    const where = {
      party: party
        ? { equals: party, mode: 'insensitive' as const }
        : undefined,
      active: filter.includeInactive ? undefined : true,
    };
    const rows =
      kind === 'leader'
        ? await this.prisma.partyLeader.findMany({
            where,
            orderBy: [{ party: 'asc' }, { rank: 'asc' }, { createdAt: 'asc' }],
          })
        : await this.prisma.partyLogo.findMany({
            where,
            orderBy: [
              { party: 'asc' },
              { isDefault: 'desc' },
              { createdAt: 'asc' },
            ],
          });
    const links = await this.media
      .signedUrls(rows.flatMap((row) => (row.mediaPath ? [row.mediaPath] : [])))
      .catch(() => new Map<string, string | null>());
    return rows.map(({ contentHash: _hash, ...row }) => ({
      ...row,
      costUsd:
        'costUsd' in row && row.costUsd != null ? Number(row.costUsd) : null,
      imageUrl: links.get(row.mediaPath ?? '') ?? null,
    }));
  }

  /** The parties that have leaders or logos, with how many of each. */
  async parties() {
    this.ready();
    const [leaders, logos] = await Promise.all([
      this.prisma.partyLeader.groupBy({
        by: ['party'],
        where: { status: 'done', active: true },
        _count: { _all: true },
      }),
      this.prisma.partyLogo.groupBy({
        by: ['party'],
        where: { status: 'done', active: true },
        _count: { _all: true },
      }),
    ]);
    const byParty = new Map<
      string,
      { party: string; leaders: number; logos: number }
    >();
    for (const { party, _count } of leaders)
      byParty.set(party, { party, leaders: _count._all, logos: 0 });
    for (const { party, _count } of logos)
      byParty.set(party, {
        party,
        leaders: byParty.get(party)?.leaders ?? 0,
        logos: _count._all,
      });
    return [...byParty.values()].sort((a, b) => a.party.localeCompare(b.party));
  }

  async update(kind: AssetKind, id: string, patch: AssetUpdate) {
    this.ready();
    const party =
      patch.party !== undefined ? canonicalParty(patch.party) : undefined;
    if (patch.party !== undefined && !party)
      throw new BadRequestException('Party cannot be empty');
    if (kind === 'leader') {
      await this.findLeader(id);
      await this.prisma.partyLeader.update({
        where: { id },
        data: {
          party: party ?? undefined,
          name: patch.name,
          rank: patch.rank,
          active: patch.active,
        },
      });
    } else {
      const logo = await this.findLogo(id);
      await this.prisma.$transaction(async (tx) => {
        const finalParty = party ?? logo.party;
        // One default per party: setting it clears the others.
        if (patch.isDefault)
          await tx.partyLogo.updateMany({
            where: { party: finalParty, id: { not: id } },
            data: { isDefault: false },
          });
        await tx.partyLogo.update({
          where: { id },
          data: {
            party: party ?? undefined,
            name: patch.name,
            active: patch.active,
            isDefault: patch.isDefault,
          },
        });
      });
    }
    return (await this.list(kind, { includeInactive: true })).find(
      (row) => row.id === id,
    );
  }

  async remove(kind: AssetKind, id: string) {
    this.ready();
    const row =
      kind === 'leader' ? await this.findLeader(id) : await this.findLogo(id);
    if (row.mediaPath) await this.media.remove(row.mediaPath);
    if (kind === 'leader')
      await this.prisma.partyLeader.delete({ where: { id } });
    else await this.prisma.partyLogo.delete({ where: { id } });
    return { id, deleted: true };
  }

  private async findLeader(id: string) {
    const row = await this.prisma.partyLeader.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Leader not found');
    return row;
  }

  private async findLogo(id: string) {
    const row = await this.prisma.partyLogo.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Logo not found');
    return row;
  }

  private ready() {
    this.prisma.assertConfigured();
    if (!this.media.configured)
      throw new ServiceUnavailableException(
        'Media bucket is not configured: set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY',
      );
  }
}

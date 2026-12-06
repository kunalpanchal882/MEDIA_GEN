import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { z } from 'zod';
import {
  MAX_UPLOAD_BYTES,
  type UploadedImage,
} from '../common/utils/image.util.js';
import { PARTIES, STATES } from '../playground/affiliation.js';
import { BrandAssetsService, type AssetKind } from './brand-assets.service.js';
import {
  MAX_ASSETS_PER_BATCH,
  MAX_POSTERS_PER_BATCH,
} from './catalog.constants.js';
import { CATEGORIES } from './category.js';
import { PosterCatalogService } from './poster-catalog.service.js';
import { TemplateEmbeddingService } from './template-embedding.service.js';
import { UploadBatchesService } from './upload-batches.service.js';

type Upload = UploadedImage & { originalname?: string };

const idSchema = z.uuid();
const batchQuerySchema = z.object({
  batchId: z
    .string()
    .optional()
    .transform((value) => value || undefined)
    .pipe(z.uuid().optional()),
});
const createBatchSchema = z.object({
  kind: z.enum(['posters', 'leaders', 'logos']),
  label: z.string().trim().max(300).optional(),
  imageCount: z.number().int().min(0).max(100_000).default(0),
});
const listBatchesSchema = z.object({
  kind: z.enum(['posters', 'leaders', 'logos']).optional(),
  take: z.coerce.number().int().min(1).max(100).default(20),
});
const kindSchema = z
  .enum(['leaders', 'logos'])
  .transform((value): AssetKind => (value === 'leaders' ? 'leader' : 'logo'));
const posterQuerySchema = z.object({
  status: z.enum(['pending', 'processing', 'done', 'failed']).optional(),
  party: z.string().trim().max(60).optional(),
  state: z.string().trim().max(60).optional(),
  category: z.string().trim().max(60).optional(),
  q: z.string().trim().max(100).optional(),
  take: z.coerce.number().int().min(1).max(200).default(50),
  skip: z.coerce.number().int().min(0).default(0),
});
/** A value sets the field, "" or null clears it, a missing key leaves it. */
const affiliationSchema = z.object({
  party: z.string().trim().max(60).nullable().optional(),
  state: z.string().trim().max(60).nullable().optional(),
  category: z.string().trim().max(60).nullable().optional(),
});
const addAssetSchema = z.object({
  batchId: z
    .string()
    .optional()
    .transform((value) => value || undefined)
    .pipe(z.uuid().optional()),
  party: z.string().trim().min(1).max(60),
  name: z.string().trim().max(120).optional(),
  rank: z.coerce.number().int().min(0).max(10_000).optional(),
});
const assetQuerySchema = z.object({
  party: z.string().trim().max(60).optional(),
  all: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
});
const updateAssetSchema = z.object({
  party: z.string().trim().min(1).max(60).optional(),
  name: z
    .string()
    .trim()
    .max(120)
    .nullable()
    .optional()
    .transform((value) => (value === '' ? null : value)),
  rank: z.number().int().min(0).max(10_000).optional(),
  active: z.boolean().optional(),
  isDefault: z.boolean().optional(),
});

const filesOf = (files: Upload[] | undefined) =>
  (files ?? []).map((file) => ({
    buffer: file.buffer,
    originalname: file.originalname,
  }));

/**
 * The catalog management page and its API: batch poster extraction, and the separate leader and logo flow.
 * Everything is stored in Supabase (rows via Prisma, files in the media bucket).
 */
@ApiTags('catalog')
@Controller('catalog')
@SkipThrottle()
export class CatalogController {
  constructor(
    private readonly posters: PosterCatalogService,
    private readonly assets: BrandAssetsService,
    private readonly batches: UploadBatchesService,
    private readonly templateEmbeddings: TemplateEmbeddingService,
  ) {}

  @Get()
  @ApiExcludeEndpoint()
  @Header('content-type', 'text/html; charset=utf-8')
  @Header('cache-control', 'no-store')
  page() {
    // Read on each request so the page can be edited without a rebuild.
    return readFile(resolve('assets/catalog/index.html'), 'utf8');
  }

  @Get('affiliations')
  async affiliations() {
    return {
      parties: PARTIES.map(([name]) => name),
      states: STATES.map(([name]) => name),
      categories: await this.posters
        .categories()
        .catch(() => CATEGORIES.map(([name]) => name)),
    };
  }

  /** Stores a batch of posters and queues them; they are extracted one at a time in the background. */
  @Post('posters')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FilesInterceptor('images', MAX_POSTERS_PER_BATCH, {
      limits: { fileSize: MAX_UPLOAD_BYTES },
      // Browsers send file names as UTF-8 (Marathi, Hindi, folder paths with ›); multer reads latin1 by default.
      defParamCharset: 'utf8',
    }),
  )
  addPosters(
    @Query({ schema: batchQuerySchema })
    query: z.infer<typeof batchQuerySchema>,
    @UploadedFiles() files: Upload[] | undefined,
  ) {
    return this.posters.addBatch(filesOf(files), query.batchId);
  }

  @Get('posters')
  listPosters(
    @Query({ schema: posterQuerySchema })
    query: z.infer<typeof posterQuerySchema>,
  ) {
    return this.posters.list(query);
  }

  @Get('posters/summary')
  summary() {
    return this.posters.summary();
  }

  /** Starts embedding (for template search) every extracted poster that has none yet; runs in the background. */
  @Post('posters/embed-missing')
  @HttpCode(HttpStatus.ACCEPTED)
  embedMissing() {
    return this.templateEmbeddings.startMissing();
  }

  /** How many posters are embedded and missing, and the latest embedding run's progress. */
  @Get('posters/embedding')
  embeddingStatus() {
    return this.templateEmbeddings.status();
  }

  @Post('posters/retry-failed')
  @HttpCode(HttpStatus.OK)
  retryFailed() {
    return this.posters.retryFailed();
  }

  @Get('posters/:id')
  poster(@Param('id', { schema: idSchema }) id: string) {
    return this.posters.get(id);
  }

  /** Sets or clears party, state or category by hand; a later rerun keeps what was changed. */
  @Patch('posters/:id')
  updatePoster(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: affiliationSchema })
    body: z.infer<typeof affiliationSchema>,
  ) {
    return this.posters.updateAffiliation(id, body);
  }

  @Post('posters/:id/retry')
  @HttpCode(HttpStatus.OK)
  retry(@Param('id', { schema: idSchema }) id: string) {
    return this.posters.retry(id);
  }

  @Delete('posters/:id')
  removePoster(@Param('id', { schema: idSchema }) id: string) {
    return this.posters.remove(id);
  }

  /** The parties that have leaders or logos stored. */
  @Get('parties')
  parties() {
    return this.assets.parties();
  }

  /** Opens an upload batch before its images are sent (in several requests); its id goes with each request. */
  @Post('batches')
  createBatch(
    @Body({ schema: createBatchSchema })
    body: z.infer<typeof createBatchSchema>,
  ) {
    return this.batches.create(body.kind, body);
  }

  /** Recent upload batches: what came in, how far along they are, and what each cost. */
  @Get('batches')
  listBatches(
    @Query({ schema: listBatchesSchema })
    query: z.infer<typeof listBatchesSchema>,
  ) {
    return this.batches.list(query.kind, query.take);
  }

  @Get('batches/:id')
  batch(@Param('id', { schema: idSchema }) id: string) {
    return this.batches.get(id);
  }

  /** Adds leader or logo images for one party: normalised, stored, recorded. Leader photos take ~30 s each. */
  @Post(':kind')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FilesInterceptor('images', MAX_ASSETS_PER_BATCH, {
      limits: { fileSize: MAX_UPLOAD_BYTES },
      // Browsers send file names as UTF-8 (Marathi, Hindi, folder paths with ›); multer reads latin1 by default.
      defParamCharset: 'utf8',
    }),
  )
  addAssets(
    @Param('kind', { schema: kindSchema }) kind: AssetKind,
    @Body({ schema: addAssetSchema }) body: z.infer<typeof addAssetSchema>,
    @UploadedFiles() files: Upload[] | undefined,
  ) {
    if (!files?.length) throw new BadRequestException('Add at least one image');
    return this.assets.add(kind, body, filesOf(files), body.batchId);
  }

  @Get(':kind')
  listAssets(
    @Param('kind', { schema: kindSchema }) kind: AssetKind,
    @Query({ schema: assetQuerySchema })
    query: z.infer<typeof assetQuerySchema>,
  ) {
    return this.assets.list(kind, {
      party: query.party,
      includeInactive: query.all,
    });
  }

  @Patch(':kind/:id')
  updateAsset(
    @Param('kind', { schema: kindSchema }) kind: AssetKind,
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: updateAssetSchema })
    body: z.infer<typeof updateAssetSchema>,
  ) {
    return this.assets.update(kind, id, body);
  }

  @Delete(':kind/:id')
  removeAsset(
    @Param('kind', { schema: kindSchema }) kind: AssetKind,
    @Param('id', { schema: idSchema }) id: string,
  ) {
    return this.assets.remove(kind, id);
  }
}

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
  ParseFilePipe,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import {
  FileFieldsInterceptor,
  FileInterceptor,
} from '@nestjs/platform-express';
import { ApiConsumes, ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { z } from 'zod';
import {
  MAX_UPLOAD_BYTES,
  type UploadedImage,
} from '../common/utils/image.util.js';
import { PARTIES, STATES } from './affiliation.js';
import { PIPELINE_VERSIONS, PlaygroundService } from './playground.service.js';

const idSchema = z.uuid();
const createSchema = z.object({
  version: z.enum(PIPELINE_VERSIONS).default('v2'),
  prompt: z.string().trim().min(3).max(2000),
  referenceId: z
    .string()
    .optional()
    .transform((value) => value || undefined)
    .pipe(z.uuid().optional()),
  party: z.string().trim().max(60).optional(),
  state: z.string().trim().max(60).optional(),
  /** Whether to show party leaders; when "yes", their PNGs come as `leaders`. */
  addLeaders: z
    .enum(['yes', 'no'])
    .default('no')
    .transform((value) => value === 'yes'),
});
const previewSchema = z.object({ referenceId: z.uuid() });
const searchSchema = z.object({
  prompt: z.string().max(2000).default(''),
  party: z.string().trim().max(60).optional(),
  state: z.string().trim().max(60).optional(),
});
/** A value sets the field, "" or null clears it, a missing key leaves it. */
const affiliationSchema = z.object({
  party: z.string().trim().max(60).nullable().optional(),
  state: z.string().trim().max(60).nullable().optional(),
});
const fileSchema = z.object({ key: z.string().min(1).max(300) });

/** The reference-first test flow behind a two-tab page: extract references, then create posters from a prompt. */
@ApiTags('playground')
@Controller('playground')
export class PlaygroundController {
  constructor(private readonly playground: PlaygroundService) {}

  @Get()
  @ApiExcludeEndpoint()
  @Header('content-type', 'text/html; charset=utf-8')
  @Header('cache-control', 'no-store')
  page() {
    // Read on each request so the page can be edited without a rebuild.
    return readFile(resolve('assets/playground/index.html'), 'utf8');
  }

  /** Extracts one reference poster with the reference model and stores it with its analysis. */
  @Post('references')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('image', { limits: { fileSize: MAX_UPLOAD_BYTES } }),
  )
  extract(
    @UploadedFile(new ParseFilePipe())
    image: UploadedImage & { originalname?: string },
  ) {
    return this.playground.extract(
      image.buffer,
      image.originalname ?? 'reference',
    );
  }

  @Get('references')
  references() {
    return this.playground.references();
  }

  /** The known parties and states, in their one spelling: suggestions for the fields on the page. */
  @Get('affiliations')
  affiliations() {
    return {
      parties: PARTIES.map(([name]) => name),
      states: STATES.map(([name]) => name),
    };
  }

  /** The keyword search alone: how the references rank for a prompt. */
  @Get('search')
  search(@Query({ schema: searchSchema }) query: z.infer<typeof searchSchema>) {
    return this.playground.search(query.prompt, query);
  }

  @Get('references/:id')
  reference(@Param('id', { schema: idSchema }) id: string) {
    return this.playground.reference(id);
  }

  /** Sets or clears a reference's party and state by hand; nothing is extracted again. */
  @Patch('references/:id')
  updateAffiliation(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: affiliationSchema })
    body: z.infer<typeof affiliationSchema>,
  ) {
    return this.playground.updateAffiliation(id, body);
  }

  @Delete('references/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id', { schema: idSchema }) id: string) {
    return this.playground.removeReference(id);
  }

  /** Makes a poster: search, prompt, generation, checks. Takes one to three minutes. */
  @Post('create')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'character', maxCount: 1 },
        { name: 'logo', maxCount: 1 },
        { name: 'leaders', maxCount: 4 },
      ],
      { limits: { fileSize: MAX_UPLOAD_BYTES } },
    ),
  )
  create(
    @Body({ schema: createSchema }) body: z.infer<typeof createSchema>,
    @UploadedFiles()
    files: {
      character?: UploadedImage[];
      logo?: UploadedImage[];
      leaders?: UploadedImage[];
    },
  ) {
    const character = files?.character?.[0];
    if (!character)
      throw new BadRequestException('A character photo is required');
    return this.playground.create({
      version: body.version,
      prompt: body.prompt,
      referenceId: body.referenceId,
      character: character.buffer,
      logo: files.logo?.[0]?.buffer,
      party: body.party,
      state: body.state,
      addLeaders: body.addLeaders,
      leaders: (files.leaders ?? []).map((file) => file.buffer),
    });
  }

  /** Only the leaders placed on a reference (no poster made): a PNG, with the style and side in headers. */
  @Post('leaders-preview')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileFieldsInterceptor([{ name: 'leaders', maxCount: 4 }], {
      limits: { fileSize: MAX_UPLOAD_BYTES },
    }),
  )
  async previewLeaders(
    @Body({ schema: previewSchema }) body: z.infer<typeof previewSchema>,
    @UploadedFiles() files: { leaders?: UploadedImage[] },
    @Res({ passthrough: true })
    response: { setHeader(name: string, value: string): void },
  ) {
    const result = await this.playground.previewLeaders(
      body.referenceId,
      (files?.leaders ?? []).map((file) => file.buffer),
    );
    response.setHeader('x-leader-style', result.style);
    response.setHeader('x-leader-side', String(result.side));
    response.setHeader('x-leader-cutout', result.cutOut.join(','));
    response.setHeader('x-cost-usd', String(result.costUsd));
    return new StreamableFile(result.image, { type: 'image/png' });
  }

  @Get('runs')
  runs() {
    return this.playground.runs();
  }

  /** A stored reference image, poster or record. */
  @Get('file')
  @SkipThrottle()
  async file(@Query({ schema: fileSchema }) query: z.infer<typeof fileSchema>) {
    const { data, mediaType } = await this.playground.file(query.key);
    return new StreamableFile(data, { type: mediaType });
  }
}

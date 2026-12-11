import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import {
  MAX_UPLOAD_BYTES,
  type UploadedImage,
} from '../common/utils/image.util.js';
import { PIPELINE_VERSIONS } from '../playground/playground.service.js';
import {
  DEFAULT_CATALOG_LEADERS,
  MAX_CREATION_LEADERS,
} from './creations.constants.js';
import { CreationsService } from './creations.service.js';
import { POSTER_TYPES, PURPOSES } from './purposes.js';

/** Multipart sends text: "" means not given. */
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => value || undefined);
const toggle = (fallback: 'yes' | 'no') =>
  z
    .enum(['yes', 'no', 'true', 'false', '1', '0'])
    .default(fallback)
    .transform((value) => value === 'yes' || value === 'true' || value === '1');
/** Either repeated fields (leaderIds=a&leaderIds=b) or one comma-separated value. */
const idList = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((value) =>
    (Array.isArray(value) ? value : (value ?? '').split(','))
      .map((id) => id.trim())
      .filter(Boolean),
  )
  .pipe(z.array(z.uuid()).max(MAX_CREATION_LEADERS));

const createSchema = z.object({
  /** What the poster is for, in any language: "Ganesh Chaturthi wishes from …". */
  prompt: z.string().trim().min(3).max(2000),
  /**
   * The module the poster is for: news, festive, birthday, death_anniversary, custom (free image generation), or auto
   * (read from the prompt). It picks the templates searched and how the image prompt is written.
   */
  purpose: z.enum(PURPOSES).default('auto'),
  /**
   * The poster type: festive, birthday, death_anniversary or news. Sets the purpose (it wins over "purpose"); when no
   * catalog template fits the request, one of the type's fallback designs is used.
   */
  type: z.enum(POSTER_TYPES).optional(),
  version: z.enum(PIPELINE_VERSIONS).default('v2'),
  /** Skip the search and use this catalog poster as the template. */
  templateId: text(40).pipe(z.uuid().optional()),
  party: text(60),
  state: text(60),
  category: text(60),
  language: text(40),
  /** Only search templates of this shape, e.g. "4:5". */
  aspectRatio: text(10),
  addLeaders: toggle('no'),
  /** Catalog leaders to show (needs addLeaders). */
  leaderIds: idList,
  /** With addLeaders and no leaders given: how many of the party's leaders to take from the catalog. */
  leaderCount: z.coerce
    .number()
    .int()
    .min(0)
    .max(MAX_CREATION_LEADERS)
    .default(DEFAULT_CATALOG_LEADERS),
  /** auto: decide from the template; own: always use the party's/uploaded logo; template: keep the template's. */
  logoMode: z.enum(['auto', 'own', 'template']).default('auto'),
  /** A catalog logo instead of uploading one. */
  logoId: text(40).pipe(z.uuid().optional()),
  /** Only use templates of the same category and party. */
  strict: toggle('no'),
});
const listSchema = z.object({
  status: z.enum(['pending', 'processing', 'done', 'failed']).optional(),
  take: z.coerce.number().int().min(1).max(100).default(20),
  skip: z.coerce.number().int().min(0).default(0),
});

/** The poster creation API: submit a request, then poll it. */
@ApiTags('creations')
@Controller('v1/creations')
export class CreationsController {
  constructor(private readonly creations: CreationsService) {}

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'character', maxCount: 1 },
        { name: 'logo', maxCount: 1 },
        { name: 'leaders', maxCount: MAX_CREATION_LEADERS },
      ],
      { limits: { fileSize: MAX_UPLOAD_BYTES }, defParamCharset: 'utf8' },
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
    // The person photo is optional: without one, the poster is made without a main person.
    const { type, ...rest } = body;
    return this.creations.create({
      ...rest,
      purpose: type ?? rest.purpose,
      character: files?.character?.[0]?.buffer,
      logo: files?.logo?.[0]?.buffer,
      leaders: (files?.leaders ?? []).map((file) => file.buffer),
    });
  }

  @Get()
  list(@Query({ schema: listSchema }) query: z.infer<typeof listSchema>) {
    return this.creations.list(query);
  }

  @Get(':id')
  get(@Param('id', { schema: z.uuid() }) id: string) {
    return this.creations.get(id);
  }
}

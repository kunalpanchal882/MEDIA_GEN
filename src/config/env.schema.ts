import type { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import { EXTRACTION_VERSION_NAMES } from '../library/extraction-versions.js';

const ratio = z.coerce.number().min(0).max(1);
const emptyAsMissing = (value: unknown) => (value === '' ? undefined : value);

/** Validated at startup: a missing or malformed variable stops the app before it serves anything. */
export const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  /**
   * Which parts of the app start. "full": everything. "creations": only poster creation (POST /v1/creations), template
   * search, the catalog and the studio page; no Drizzle database, Drive, library, posters or evaluations, and two queue
   * workers instead of six.
   */
  APP_PROFILE: z.enum(['full', 'creations']).default('full'),
  CORS_ORIGINS: z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),

  DATABASE_URL: z.url(),

  /**
   * Supabase: Postgres for the catalog tables (Prisma) and the media bucket.
   * Optional so the rest of the app starts without them; the catalog flows refuse to run until set.
   */
  SUPABASE_URL: z.preprocess(emptyAsMissing, z.url().optional()),
  SUPABASE_SERVICE_ROLE_KEY: z.preprocess(
    emptyAsMissing,
    z.string().min(1).optional(),
  ),
  SUPABASE_MEDIA_BUCKET: z.preprocess(
    emptyAsMissing,
    z.string().min(1).default('media'),
  ),
  /** Pooled connection (port 6543) used by the app. */
  SUPABASE_DATABASE_URL: z.preprocess(emptyAsMissing, z.url().optional()),
  /** Direct or session connection (port 5432) used by `prisma migrate`. */
  SUPABASE_DIRECT_URL: z.preprocess(emptyAsMissing, z.url().optional()),
  REDIS_URL: z.url(),
  STORAGE_ROOT: z.string().default('storage'),
  /** The face-service sidecar. Optional: without it face checks and detection are skipped (logged as warnings). */
  FACE_SERVICE_URL: z.preprocess(emptyAsMissing, z.url().optional()),

  GOOGLE_GENERATIVE_AI_API_KEY: z.string().min(1),
  OPENAI_API_KEY: z.string().min(1),

  /** OAuth client (Google Cloud console → Credentials → OAuth client ID, type "Web application"). */
  GOOGLE_OAUTH_CLIENT_ID: z.string().min(1),
  GOOGLE_OAUTH_CLIENT_SECRET: z.string().min(1),
  /** Must match an authorised redirect URI of the client, e.g. http://localhost:3000/drive/oauth/callback */
  GOOGLE_OAUTH_REDIRECT_URI: z.url(),
  /** 32 random bytes, base64 (`openssl rand -base64 32`): encrypts stored Google refresh tokens. */
  DRIVE_TOKEN_KEY: z
    .string()
    .transform((value) => Buffer.from(value, 'base64'))
    .refine(
      (key) => key.length === 32,
      'DRIVE_TOKEN_KEY must be 32 bytes, base64-encoded',
    ),

  LLM_MODEL: z.string().default('gemini-3.8-flash'),
  /** Vision model that analyses library posters. */
  EXTRACTION_MODEL: z.string().default('gemini-4-carbon'),
  ART_DIRECTOR_MODEL: z.string().default('gemini-3.1-pro-preview'),
  /** Vision model of the reference-first flow (playground): extraction, prompt writing and checks. */
  REFERENCE_MODEL: z.string().default('gpt-6.2-sol'),
  /** Catalog poster extractions run at once (each is one paid vision call of about 30-60 s). */
  CATALOG_CONCURRENCY: z.coerce.number().int().min(1).max(50).default(10),
  /** Text model that checks a found template fits the request and fills fallback prompts; LLM_MODEL when unset. */
  ALIGNMENT_MODEL: z.string().optional(),
  /** USD per million tokens for language models, by model id, e.g. {"gpt-6.2-sol":{"input":2,"output":10}}. */
  LLM_PRICES_USD: z
    .string()
    .default('{}')
    .transform((value) =>
      z
        .record(
          z.string(),
          z.object({
            input: z.number().nonnegative(),
            output: z.number().nonnegative(),
          }),
        )
        .parse(JSON.parse(value)),
    ),
  EMBEDDING_MODEL: z.string().default('gemini-embedding-2'),
  NANO_BANANA_PRO_MODEL: z.string().default('gemini-3-pro-image-preview'),
  NANO_BANANA_2_MODEL: z.string().default('gemini-3.1-flash-image-preview'),
  GPT_IMAGE_MODEL: z.string().default('gpt-image-2.6-sunburst'),
  /** USD per generated image, by model id, e.g. {"gemini-3-pro-image-preview":0.13}. Unknown models report no cost. */
  IMAGE_PRICES_USD: z
    .string()
    .default('{}')
    .transform((value) =>
      z.record(z.string(), z.number().nonnegative()).parse(JSON.parse(value)),
    ),

  /**
   * USD per million image tokens, by model id, for models billed by tokens (GPT Image), e.g.
   * {"gpt-image-2.6-sunburst":{"input":8,"output":30}}. Takes precedence over IMAGE_PRICES_USD when the call reports usage.
   */
  IMAGE_TOKEN_PRICES_USD: z
    .string()
    .default('{}')
    .transform((value) =>
      z
        .record(
          z.string(),
          z.object({
            input: z.number().nonnegative(),
            output: z.number().nonnegative(),
          }),
        )
        .parse(JSON.parse(value)),
    ),

  /** The extraction prompt version new uploads use and retrieval reads; see library/extraction-versions.ts. */
  EXTRACTION_VERSION: z.enum(EXTRACTION_VERSION_NAMES).default('v1'),
  LIBRARY_MIN_SIDE_PX: z.coerce.number().int().positive().default(768),
  LIBRARY_DUPLICATE_MAX_BITS: z.coerce.number().int().min(0).max(64).default(6),
  RETRIEVAL_TOP_K: z.coerce.number().int().min(1).max(5).default(3),
  RETRIEVAL_CANDIDATES: z.coerce.number().int().min(5).max(200).default(40),
  /** MMR trade-off: 1 ranks by relevance only, lower values favour layouts unlike those already picked. */
  RETRIEVAL_MMR_LAMBDA: ratio.default(0.7),

  QA_FACE_MIN_SIMILARITY: ratio.default(0.45),
  QA_LAYOUT_MIN_IOU: ratio.default(0.5),
  QA_CRITIC_MIN_SCORE: z.coerce.number().min(1).max(10).default(7),
  QA_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(6).default(4),
  QA_TEXT_FAILURES_BEFORE_COMPOSITE: z.coerce.number().int().min(1).default(2),

  /** Font for composited text and the compliance label: a family name inside POSTER_FONT_FILE (bundled, OFL). */
  POSTER_FONT_FAMILY: z.string().default('Khand Bold'),
  POSTER_FONT_FILE: z.string().default('assets/fonts/Khand-Bold.ttf'),
  /** The bundled OFL display fonts the layered generator sets type with, relative to the working directory. */
  FONTS_DIR: z.string().default('assets/fonts'),
  /** A generated cutout must match the original photo's face at least this well (it should be the same face). */
  CUTOUT_MIN_FACE_SIMILARITY: ratio.default(0.6),
  COMPLIANCE_LABEL: z.string().default('AI-Generated'),
  /** bar: a visible band on the poster; metadata: no band, the label is written into the image's EXIF only. */
  COMPLIANCE_LABEL_MODE: z.enum(['bar', 'metadata']).default('bar'),
  COMPLIANCE_LABEL_AREA: z.coerce.number().min(0.1).max(0.3).default(0.1),
});

export type Env = z.infer<typeof envSchema>;
export type AppConfig = ConfigService<Env, true>;

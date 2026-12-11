export const CATALOG_QUEUE = 'catalog';

/** One poster to extract: its row already exists and its file is in the media bucket. */
export interface ExtractPosterJob {
  posterId: string;
}

/**
 * Which version of the reference extraction made a row. The schema and instructions are the playground's own
 * (reference.schema.ts); bump this when they change so old rows can be found and redone.
 */
export const POSTER_EXTRACTION_VERSION = 'reference-v2';

/** Files of one upload checked and stored at once (before their extractions are queued). */
export const UPLOAD_CONCURRENCY = 5;

/** Most posters in one upload. */
export const MAX_POSTERS_PER_BATCH = 50;
/** Most leader or logo images in one upload. */
export const MAX_ASSETS_PER_BATCH = 20;
/** Side of the square leader and logo images. */
export const ASSET_SIZE = 1024;

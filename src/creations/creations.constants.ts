export const CREATIONS_QUEUE = 'creations';

export interface RunCreationJob {
  creationId: string;
}

/** Most leaders on one poster (catalog and uploaded together). */
export const MAX_CREATION_LEADERS = 4;
/** Leaders taken from the catalog when the caller wants leaders but names none: the party's first by rank. */
export const DEFAULT_CATALOG_LEADERS = 2;
/** Results kept with a creation from the template search. */
export const KEPT_SEARCH_RESULTS = 10;
/** Creations run at once (each makes several paid model calls and takes one to three minutes). */
export const CREATION_CONCURRENCY = 2;

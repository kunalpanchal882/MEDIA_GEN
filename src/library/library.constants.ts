import type { ExtractionVersion } from './extraction-versions.js';

export const LIBRARY_QUEUE = 'library';
export const EXTRACT_DESIGN_JOB = 'extract-design';

export interface ExtractDesignJob {
  designId: string;
  version: ExtractionVersion;
}

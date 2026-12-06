import type { Design, DesignExtraction } from '../database/schema/designs.js';

/** What the API says about a library design and each version's extraction: never the stored embedding or hash. */
export const toDesignResponse = (
  design: Design,
  extractions: DesignExtraction[],
) => ({
  id: design.id,
  source: design.source,
  license: design.license,
  rightsHolder: design.rightsHolder,
  width: design.width,
  height: design.height,
  selectedCount: design.selectedCount,
  measurements: design.measurements,
  createdAt: design.createdAt,
  extractions: extractions.map((extraction) => ({
    version: extraction.version,
    status: extraction.status,
    statusReason: extraction.statusReason,
    model: extraction.model,
    durationMs: extraction.durationMs,
    confidence: extraction.confidence,
    needsReview: extraction.needsReview,
    analysis: extraction.analysis,
    updatedAt: extraction.updatedAt,
  })),
});
export type DesignResponse = ReturnType<typeof toDesignResponse>;

import { basename } from 'node:path';
import type { PosterAnalysis } from '../../src/library/poster-analysis.schema.js';

export const API_URL = (
  process.env.POSTER_API_URL ?? 'http://localhost:3000'
).replace(/\/$/, '');

export type ExtractionStatus = 'pending' | 'ready' | 'failed';

export interface Extraction {
  version: string;
  status: ExtractionStatus;
  statusReason: string | null;
  model: string | null;
  durationMs: number | null;
  confidence: number | null;
  needsReview: boolean | null;
  analysis: PosterAnalysis | null;
}

export interface Design {
  id: string;
  source: string;
  width: number;
  height: number;
  extractions: Extraction[];
}

export interface DesignRow {
  id: string;
  source: string;
  createdAt: string;
  status: ExtractionStatus | null;
  posterType: string | null;
  confidence: number | null;
  needsReview: boolean | null;
}

export interface Readiness {
  activeVersion: string;
  retrievable: number;
}

export interface PosterVariant {
  index: number;
  status: 'accepted' | 'rejected';
  model: string;
  imageUrl: string | null;
  attempts: number;
  fixes: string[];
  costUsd: number | null;
}

export interface Poster {
  id: string;
  status: 'queued' | 'processing' | 'completed' | 'failed';
  error: string | null;
  variants: PosterVariant[];
}

export interface Asset {
  id: string;
  kind: 'leader' | 'party_logo' | 'party_symbol';
  name: string;
}

/** A layered poster request: see createPosterSchema in the API. */
export interface PosterInput {
  referenceDesignId: string;
  personAssetId: string;
  logoAssetId: string;
  leaderRowAssetIds: string[];
  heroPhotoAssetId?: string;
  hero?: string;
  texts: {
    title: string;
    designation?: string;
    greeting: string;
    quote?: string;
    senderName: string;
    senderRole?: string;
  };
  variants: number;
}

/** The API's error body, `{ message: string | string[] }`, as one readable line. */
export class ApiError extends Error {}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, init);
  } catch {
    throw new ApiError(`Cannot reach the API at ${API_URL}. Is it running?`);
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = (body as { message?: string | string[] } | null)?.message;
    throw new ApiError(
      Array.isArray(message)
        ? message.join('; ')
        : (message ?? `HTTP ${response.status}`),
    );
  }
  return body as T;
}

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

export const api = {
  uploadDesign(
    path: string,
    meta: { source: string; license: string; rightsHolder: string },
  ): Promise<Design> {
    const form = new FormData();
    form.append('image', Bun.file(path), basename(path));
    for (const [key, value] of Object.entries(meta)) form.append(key, value);
    return request('/library/designs', { method: 'POST', body: form });
  },
  getDesign: (id: string) => request<Design>(`/library/designs/${id}`),
  listDesigns: () => request<DesignRow[]>('/library/designs?limit=100'),
  readiness: () => request<Readiness>('/library/readiness'),
  listAssets: () => request<Asset[]>('/assets'),
  createPoster: (input: PosterInput) =>
    request<Pick<Poster, 'id' | 'status'>>('/posters', json(input)),
  getPoster: (id: string) => request<Poster>(`/posters/${id}`),
  async downloadImage(imageUrl: string, file: string): Promise<void> {
    const response = await fetch(`${API_URL}${imageUrl}`);
    if (!response.ok) throw new ApiError(`Image download: HTTP ${response.status}`);
    await Bun.write(file, response);
  },
};

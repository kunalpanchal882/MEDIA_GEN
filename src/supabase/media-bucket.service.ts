import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Env } from '../config/env.schema.js';

export interface StoredMedia {
  /** Storage object id (uuid) returned by Supabase. */
  id: string;
  /** Path inside the bucket. */
  path: string;
}

/** Uploads files to the Supabase media bucket with the service-role key (server side only). */
@Injectable()
export class MediaBucketService {
  private readonly logger = new Logger(MediaBucketService.name);
  private readonly client: SupabaseClient | null;
  readonly bucket: string;

  constructor(config: ConfigService<Env, true>) {
    const url = config.get('SUPABASE_URL', { infer: true });
    const key = config.get('SUPABASE_SERVICE_ROLE_KEY', { infer: true });
    this.bucket = config.get('SUPABASE_MEDIA_BUCKET', { infer: true });
    this.client =
      url && key
        ? createClient(url, key, {
            auth: { persistSession: false, autoRefreshToken: false },
          })
        : null;
    if (!this.client)
      this.logger.warn(
        'SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set: media bucket unavailable',
      );
  }

  get configured(): boolean {
    return this.client !== null;
  }

  /** Uploads (or overwrites) `path` and returns the object's id and path. */
  async upload(
    path: string,
    body: Buffer,
    contentType: string,
  ): Promise<StoredMedia> {
    const client = this.require();
    const { data, error } = await client.storage
      .from(this.bucket)
      .upload(path, body, { contentType, upsert: true });
    if (error)
      throw new Error(`Media upload failed for ${path}: ${error.message}`);
    return { id: data.id, path: data.path };
  }

  async download(path: string): Promise<Buffer> {
    const { data, error } = await this.require()
      .storage.from(this.bucket)
      .download(path);
    if (error)
      throw new Error(`Media download failed for ${path}: ${error.message}`);
    return Buffer.from(await data.arrayBuffer());
  }

  async remove(path: string): Promise<void> {
    const { error } = await this.require()
      .storage.from(this.bucket)
      .remove([path]);
    if (error)
      throw new Error(`Media delete failed for ${path}: ${error.message}`);
  }

  /** Short-lived signed URL for showing an image in the management page. */
  async signedUrl(path: string, seconds = 3600): Promise<string> {
    const { data, error } = await this.require()
      .storage.from(this.bucket)
      .createSignedUrl(path, seconds);
    if (error) throw new Error(`Could not sign ${path}: ${error.message}`);
    return data.signedUrl;
  }

  /** Signed URLs for many paths in one call; a path that cannot be signed maps to null. */
  async signedUrls(
    paths: string[],
    seconds = 3600,
  ): Promise<Map<string, string | null>> {
    const result = new Map<string, string | null>();
    if (!paths.length || !this.client) return result;
    const { data, error } = await this.client.storage
      .from(this.bucket)
      .createSignedUrls(paths, seconds);
    if (error) throw new Error(`Could not sign media links: ${error.message}`);
    for (const item of data)
      result.set(item.path ?? '', item.signedUrl ?? null);
    return result;
  }

  private require(): SupabaseClient {
    if (!this.client) {
      throw new Error(
        'Media bucket is not configured: set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env',
      );
    }
    return this.client;
  }
}

import { Global, Module } from '@nestjs/common';
import { MediaBucketService } from './media-bucket.service.js';

/** Makes the Supabase media bucket injectable everywhere. */
@Global()
@Module({
  providers: [MediaBucketService],
  exports: [MediaBucketService],
})
export class SupabaseModule {}

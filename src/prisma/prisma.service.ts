import {
  Injectable,
  Logger,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import type { Env } from '../config/env.schema.js';
import { PrismaClient } from '../generated/prisma/client.js';

/**
 * Prisma client for the catalog tables (poster extractions, party leaders, party logos)
 * in Supabase Postgres. The existing Drizzle tables stay on DATABASE_URL, untouched.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);
  readonly configured: boolean;

  constructor(config: ConfigService<Env, true>) {
    const url = config.get('SUPABASE_DATABASE_URL', { infer: true });
    // Without a URL the client is still built (so the app starts) but every query fails;
    // callers check `configured` first via `assertConfigured()`.
    super({
      adapter: new PrismaPg({
        connectionString: url ?? 'postgresql://unset@localhost:1/unset',
      }),
    });
    this.configured = Boolean(url);
    if (!url)
      this.logger.warn(
        'SUPABASE_DATABASE_URL is not set: catalog tables are unavailable',
      );
  }

  assertConfigured(): void {
    if (!this.configured) {
      throw new ServiceUnavailableException(
        'Catalog database is not configured: set SUPABASE_DATABASE_URL in .env',
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}

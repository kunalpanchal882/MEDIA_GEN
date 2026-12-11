import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { LocalDisk, StorageModule } from '@nestjs/storage';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AssetsModule } from './assets/assets.module.js';
import { CatalogModule } from './catalog/catalog.module.js';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';
import { envSchema, type Env } from './config/env.schema.js';
import { CreationsModule } from './creations/creations.module.js';
import { DashboardModule } from './dashboard/dashboard.module.js';
import { DatabaseModule } from './database/database.module.js';
import { DriveModule } from './drive/drive.module.js';
import { EvaluationsModule } from './evaluations/evaluations.module.js';
import { HealthModule } from './health/health.module.js';
import { LivenessModule } from './health/liveness.module.js';
import { LibraryModule } from './library/library.module.js';
import { PlaygroundModule } from './playground/playground.module.js';
import { PostersModule } from './posters/posters.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { SupabaseModule } from './supabase/supabase.module.js';
import { TemplatesModule } from './templates/templates.module.js';

/**
 * The feature modules for APP_PROFILE (read after ConfigModule.forRoot has loaded .env). "creations" runs only poster
 * creation, template search, the catalog and the studio page: no Drizzle database and two queue workers.
 */
function profileModules() {
  if (process.env.APP_PROFILE === 'creations')
    return [
      DashboardModule,
      LivenessModule,
      CatalogModule,
      TemplatesModule,
      CreationsModule,
    ];
  return [
    DashboardModule,
    DatabaseModule,
    CatalogModule,
    HealthModule,
    LibraryModule,
    DriveModule,
    AssetsModule,
    PostersModule,
    EvaluationsModule,
    PlaygroundModule,
    TemplatesModule,
    CreationsModule,
  ];
}

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validationSchema: envSchema }),
    PrismaModule,
    SupabaseModule,
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        const url = new URL(config.get('REDIS_URL', { infer: true }));
        return {
          connection: {
            host: url.hostname,
            port: Number(url.port || 6379),
            username: url.username || undefined,
            password: url.password || undefined,
            tls: url.protocol === 'rediss:' ? {} : undefined,
          },
        };
      },
    }),
    // Local disk here; an S3Disk (S3, R2, MinIO) drops in without changing any service.
    StorageModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        disks: {
          local: new LocalDisk({
            root: config.get('STORAGE_ROOT', { infer: true }),
          }),
        },
      }),
    }),
    ThrottlerModule.forRoot({ throttlers: [{ ttl: 60_000, limit: 100 }] }),
    ...profileModules(),
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}

import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { LibraryModule } from '../library/library.module.js';
import { DriveAuthService } from './drive-auth.service.js';
import { DriveImportService } from './drive-import.service.js';
import { DRIVE_QUEUE } from './drive.constants.js';
import { DriveController } from './drive.controller.js';
import { DriveProcessor } from './drive.processor.js';
import { DriveRepository } from './repository/drive.repository.js';

@Module({
  imports: [
    LibraryModule,
    BullModule.registerQueue({
      name: DRIVE_QUEUE,
      // Reruns are cheap: files already imported are skipped before download.
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 30_000 },
        removeOnComplete: 100,
        removeOnFail: 500,
      },
    }),
  ],
  controllers: [DriveController],
  providers: [
    DriveRepository,
    DriveAuthService,
    DriveImportService,
    DriveProcessor,
  ],
})
export class DriveModule {}

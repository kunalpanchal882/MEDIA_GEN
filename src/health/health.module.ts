import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { POSTERS_QUEUE } from '../posters/posters.constants.js';
import { HealthController } from './health.controller.js';

@Module({
  imports: [
    TerminusModule.forRoot({ gracefulShutdownTimeoutMs: 2000 }),
    BullModule.registerQueue({ name: POSTERS_QUEUE }),
  ],
  controllers: [HealthController],
})
export class HealthModule {}

import { Controller, Get, Module } from '@nestjs/common';

/** Liveness only (the "creations" profile has no Drizzle database to check): the process answers. */
@Controller()
export class LivenessController {
  @Get('health')
  live() {
    return { status: 'ok' };
  }
}

@Module({ controllers: [LivenessController] })
export class LivenessModule {}

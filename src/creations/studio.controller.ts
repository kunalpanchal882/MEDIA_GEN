import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Controller, Get, Header } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';

/** A test page for the whole creation flow (uploads, template search, leaders, logo, result) at GET /studio. */
@ApiExcludeController()
@Controller('studio')
export class StudioController {
  @Get()
  @Header('content-type', 'text/html; charset=utf-8')
  @Header('cache-control', 'no-store')
  page() {
    // Read on each request so the page can be edited without a rebuild.
    return readFile(resolve('assets/studio/index.html'), 'utf8');
  }
}

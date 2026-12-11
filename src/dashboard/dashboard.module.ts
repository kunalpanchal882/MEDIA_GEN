import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Controller, Get, Header, Module, Redirect } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';

/**
 * The dashboard at GET /: one page with a tab for each UI page (catalog, studio, playground, API docs), so no route
 * has to be remembered. The catalog tab opens first.
 */
@ApiExcludeController()
@Controller()
export class DashboardController {
  @Get()
  @Header('content-type', 'text/html; charset=utf-8')
  @Header('cache-control', 'no-store')
  page() {
    // Read on each request so the page can be edited without a rebuild.
    return readFile(resolve('assets/dashboard/index.html'), 'utf8');
  }

  @Get('dashboard')
  @Redirect('/', 302)
  alias() {}
}

@Module({ controllers: [DashboardController] })
export class DashboardModule {}

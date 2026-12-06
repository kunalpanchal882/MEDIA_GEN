import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Redirect,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { DriveAuthService } from './drive-auth.service.js';
import { DriveImportService } from './drive-import.service.js';
import {
  createImportSchema,
  listFoldersSchema,
  oauthCallbackSchema,
  uuidSchema,
  type CreateImport,
  type ListFolders,
  type OauthCallback,
} from './drive.schemas.js';

@ApiTags('drive')
@Controller('drive')
export class DriveController {
  constructor(
    private readonly auth: DriveAuthService,
    private readonly imports: DriveImportService,
  ) {}

  /** Open in a browser: redirects to Google, where the account owner grants read-only Drive access. */
  @Get('connect')
  @Redirect()
  async connect() {
    return {
      url: await this.auth.authorizationUrl(),
      statusCode: HttpStatus.FOUND,
    };
  }

  /** Google redirects here after consent; answers with the new connection's id. */
  @Get('oauth/callback')
  callback(@Query({ schema: oauthCallbackSchema }) query: OauthCallback) {
    return this.auth.completeAuthorization(query);
  }

  @Get('connections/:id/folders')
  folders(
    @Param('id', { schema: uuidSchema }) id: string,
    @Query({ schema: listFoldersSchema }) query: ListFolders,
  ) {
    return this.imports.listFolders(id, query);
  }

  /** Revokes the Google grant and deletes the stored token. */
  @Delete('connections/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  disconnect(@Param('id', { schema: uuidSchema }) id: string) {
    return this.auth.disconnect(id);
  }

  /** Queues the import of a folder (id or link); poll GET /drive/imports/:id for progress. */
  @Post('imports')
  @HttpCode(HttpStatus.ACCEPTED)
  createImport(@Body({ schema: createImportSchema }) body: CreateImport) {
    return this.imports.create(body);
  }

  @Get('imports/:id')
  findImport(@Param('id', { schema: uuidSchema }) id: string) {
    return this.imports.findOne(id);
  }
}

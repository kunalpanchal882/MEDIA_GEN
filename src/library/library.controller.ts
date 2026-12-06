import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseFilePipe,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import {
  MAX_UPLOAD_BYTES,
  type UploadedImage,
} from '../common/utils/image.util.js';
import {
  designIdSchema,
  ingestDesignSchema,
  listDesignsSchema,
  runExtractionSchema,
  type IngestDesign,
  type ListDesigns,
  type RunExtraction,
} from './library.schemas.js';
import { LibraryService } from './library.service.js';

@ApiTags('library')
@Controller('library')
export class LibraryController {
  constructor(private readonly library: LibraryService) {}

  /** Adds a licensed reference poster; extraction with the active version runs in the background (poll GET /library/designs/:id). */
  @Post('designs')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('image', { limits: { fileSize: MAX_UPLOAD_BYTES } }),
  )
  ingest(
    @UploadedFile(new ParseFilePipe()) image: UploadedImage,
    @Body({ schema: ingestDesignSchema }) body: IngestDesign,
  ) {
    return this.library.ingest(image.buffer, body);
  }

  /** Newest designs, each with its active-version analysis status. */
  @Get('designs')
  list(@Query({ schema: listDesignsSchema }) query: ListDesigns) {
    return this.library.list(query);
  }

  /** Whether poster generation can run: how many analysed designs the active version has. */
  @Get('readiness')
  readiness() {
    return this.library.readiness();
  }

  /** The design with every version's extraction, side by side. */
  @Get('designs/:id')
  findOne(@Param('id', { schema: designIdSchema }) id: string) {
    return this.library.findOne(id);
  }

  /** Runs a prompt version over the library (or the listed designs) in the background. */
  @Post('extractions')
  @HttpCode(HttpStatus.ACCEPTED)
  runVersion(@Body({ schema: runExtractionSchema }) body: RunExtraction) {
    return this.library.runVersion(body);
  }

  /** Per version: coverage, outcomes and mean quality, to compare prompt versions. */
  @Get('extractions/versions')
  summarizeVersions() {
    return this.library.summarizeVersions();
  }
}

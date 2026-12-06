import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { serveFile, StorageDisk } from '@nestjs/storage';
import type { Request, Response } from 'express';
import {
  createPosterSchema,
  feedbackSchema,
  posterIdSchema,
  takedownSchema,
  variantIndexSchema,
  type CreatePoster,
  type Feedback,
  type Takedown,
} from './posters.schemas.js';
import { PostersService } from './posters.service.js';

@ApiTags('posters')
@Controller('posters')
export class PostersController {
  constructor(
    private readonly posters: PostersService,
    private readonly disk: StorageDisk,
  ) {}

  /** Queues a poster request; poll GET /posters/:id for the variants and their QA reports. */
  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  create(@Body({ schema: createPosterSchema }) body: CreatePoster) {
    return this.posters.create(body);
  }

  @Get(':id')
  findOne(@Param('id', { schema: posterIdSchema }) id: string) {
    return this.posters.findOne(id);
  }

  @Get(':id/variants/:index/image')
  async image(
    @Param('id', { schema: posterIdSchema }) id: string,
    @Param('index', { schema: variantIndexSchema }) index: number,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return serveFile(this.disk, await this.posters.imageKey(id, index), {
      req,
      res,
      disposition: 'inline',
    });
  }

  /** Logs which variant the user chose and whether they edited it; feeds layout reranking. */
  @Post(':id/feedback')
  @HttpCode(HttpStatus.NO_CONTENT)
  feedback(
    @Param('id', { schema: posterIdSchema }) id: string,
    @Body({ schema: feedbackSchema }) body: Feedback,
  ) {
    return this.posters.recordFeedback(id, body);
  }

  @Post(':id/takedown')
  @HttpCode(HttpStatus.OK)
  takedown(
    @Param('id', { schema: posterIdSchema }) id: string,
    @Body({ schema: takedownSchema }) body: Takedown,
  ) {
    return this.posters.withdraw(id, body.reason);
  }
}

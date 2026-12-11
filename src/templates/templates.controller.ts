import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { TemplateSearchService } from './template-search.service.js';

const searchSchema = z.object({
  prompt: z.string().trim().max(2000).default(''),
  party: z.string().trim().max(60).optional(),
  state: z.string().trim().max(60).optional(),
  category: z.string().trim().max(60).optional(),
  language: z.string().trim().max(40).optional(),
  aspectRatio: z.string().trim().max(10).optional(),
  addLeaders: z.boolean().optional(),
  /** A person photo will be given (true) or not (false): templates with, or without, a main person rank higher. */
  person: z.boolean().optional(),
  strict: z.boolean().optional(),
  limit: z.number().int().min(1).max(50).default(12),
  excludeIds: z.array(z.uuid()).max(200).optional(),
});

/** Template search over the extracted catalog posters. */
@ApiTags('templates')
@Controller('v1/templates')
export class TemplatesController {
  constructor(private readonly templates: TemplateSearchService) {}

  @Post('search')
  @HttpCode(HttpStatus.OK)
  search(@Body({ schema: searchSchema }) body: z.infer<typeof searchSchema>) {
    return this.templates.search(body);
  }

  @Get(':id')
  get(@Param('id', { schema: z.uuid() }) id: string) {
    return this.templates.get(id);
  }
}

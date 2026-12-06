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
import {
  createEvaluationSchema,
  evaluationIdSchema,
  type CreateEvaluation,
} from './evaluations.schemas.js';
import { EvaluationsService } from './evaluations.service.js';

@ApiTags('evaluations')
@Controller('evaluations')
export class EvaluationsController {
  constructor(private readonly evaluations: EvaluationsService) {}

  /** Queues a run of the request set through each model; poll GET /evaluations/:id for the comparison. */
  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  create(@Body({ schema: createEvaluationSchema }) body: CreateEvaluation) {
    return this.evaluations.create(body);
  }

  @Get(':id')
  findOne(@Param('id', { schema: evaluationIdSchema }) id: string) {
    return this.evaluations.findOne(id);
  }
}

import {
  ArgumentsHost,
  Catch,
  HttpException,
  HttpStatus,
  Logger,
  type ExceptionFilter,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { AiModelError } from '@nestjs/ai';
import { STATUS_CODES } from 'node:http';

interface ErrorBody {
  statusCode: number;
  error: string;
  message: string | string[];
  /** A structured exception body without a message (terminus's per-check report on /ready). */
  details?: object;
  path: string;
  timestamp: string;
}

/**
 * The one place errors become responses: `HttpException`s (validation, 404s, 409s, throttling) keep their
 * status and message; a model provider that failed after its retries is a 502; anything else is logged once
 * and answered with a generic 500, so internals never leak.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  constructor(private readonly adapterHost: HttpAdapterHost) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const { httpAdapter } = this.adapterHost;
    const ctx = host.switchToHttp();
    const [statusCode, message, details] = this.describe(exception);
    const body: ErrorBody = {
      statusCode,
      error: STATUS_CODES[statusCode] ?? 'Error',
      message,
      details,
      path: httpAdapter.getRequestUrl(ctx.getRequest()) as string,
      timestamp: new Date().toISOString(),
    };
    httpAdapter.reply(ctx.getResponse(), body, statusCode);
  }

  private describe(exception: unknown): [number, string | string[], object?] {
    if (exception instanceof HttpException) {
      const response = exception.getResponse();
      if (typeof response === 'string')
        return [exception.getStatus(), response];
      const { message } = response as { message?: string | string[] };
      return message
        ? [exception.getStatus(), message]
        : [exception.getStatus(), exception.message, response];
    }
    if (exception instanceof AiModelError) {
      this.logger.warn('Model provider failed', { error: exception.message });
      return [
        HttpStatus.BAD_GATEWAY,
        'The model provider failed; try again later',
      ];
    }
    this.logger.error(
      'Unhandled error',
      exception instanceof Error ? exception.stack : String(exception),
    );
    return [HttpStatus.INTERNAL_SERVER_ERROR, 'Internal server error'];
  }
}

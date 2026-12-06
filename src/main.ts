import { ConsoleLogger, StandardSchemaValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';
import type { Env } from './config/env.schema.js';

const app = await NestFactory.create<NestExpressApplication>(AppModule, {
  logger: new ConsoleLogger({
    json: true,
    logLevels: ['log', 'warn', 'error', 'fatal'],
  }),
});

const config = app.get<ConfigService<Env, true>>(ConfigService);

app.useGlobalPipes(new StandardSchemaValidationPipe());
app.enableCors({ origin: config.get('CORS_ORIGINS', { infer: true }) });
app.set('trust proxy', 1);
app.enableShutdownHooks();

SwaggerModule.setup('docs', app, () =>
  SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('Poster Generation API')
      .setVersion('1.0')
      .build(),
  ),
);

const server = app.getHttpServer();
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;

await app.listen(config.get('PORT', { infer: true }), '0.0.0.0');

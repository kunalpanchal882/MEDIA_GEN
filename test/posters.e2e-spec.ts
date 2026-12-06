import {
  HttpStatus,
  type INestApplication,
  StandardSchemaValidationPipe,
} from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { StorageDisk } from '@nestjs/storage';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter.js';
import { PostersController } from '../src/posters/posters.controller.js';
import { PostersService } from '../src/posters/posters.service.js';

describe('Posters HTTP contract (e2e)', () => {
  let app: INestApplication<App>;
  const posters = { create: vi.fn(), findOne: vi.fn() };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [PostersController],
      providers: [
        { provide: PostersService, useValue: posters },
        { provide: StorageDisk, useValue: {} },
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    await app.init();
  });

  afterAll(() => app.close());

  it('queues a valid request with 202 and the schema defaults applied', async () => {
    posters.create.mockResolvedValue({ id: 'r1', status: 'queued' });
    await request(app.getHttpServer())
      .post('/posters')
      .send({ prompt: 'Rally poster: विशाल जनसभा, 12 मई, रामलीला मैदान' })
      .expect(HttpStatus.ACCEPTED, { id: 'r1', status: 'queued' });
    expect(posters.create).toHaveBeenCalledWith(
      expect.objectContaining({
        aspect: '4:5',
        variants: 2,
        priority: 'quality',
        leaderAssetIds: [],
      }),
    );
  });

  it('answers an invalid body with 400 in the error shape', async () => {
    const { body } = await request(app.getHttpServer())
      .post('/posters')
      .send({ prompt: 'short', variants: 9 })
      .expect(400);
    expect(body).toMatchObject({
      statusCode: 400,
      error: 'Bad Request',
      path: '/posters',
    });
    expect(body.message).toEqual(
      expect.arrayContaining([
        expect.stringContaining('prompt'),
        expect.stringContaining('variants'),
      ]),
    );
  });

  it('answers an unexpected error with a generic 500', async () => {
    posters.findOne.mockRejectedValue(
      new Error('connection refused at 10.0.0.5'),
    );
    const { body } = await request(app.getHttpServer())
      .get('/posters/0b6f1a52-8a51-4f1e-9b0b-3c3a2f0d9b11')
      .expect(500);
    expect(body).toMatchObject({
      statusCode: 500,
      message: 'Internal server error',
    });
  });
});

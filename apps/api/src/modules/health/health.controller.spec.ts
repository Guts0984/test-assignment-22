import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import { healthSchema } from '@kitty/shared/health/health';
import { HealthModule } from './health.module';

let app: INestApplication;
let base = '';

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [HealthModule] }).compile();
  app = moduleRef.createNestApplication();
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl();
});
afterAll(async () => {
  await app.close();
});

describe('GET /health', () => {
  it('answers over real HTTP with the shared health shape', async () => {
    const res = await fetch(`${base}/health`);
    expect(res.status).toBe(200);
    expect(healthSchema.parse(await res.json()).service).toBe('api');
  });
});

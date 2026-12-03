// Writes openapi.json without a database, Redis or a listening server (preview mode).
import 'reflect-metadata';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import type { Core } from './infra/core';
import { buildOpenApi } from './openapi';

const write = async (): Promise<void> => {
  // Preview mode never instantiates providers, so no core services are needed.
  const app = await NestFactory.create(AppModule.register({} as Core), {
    preview: true,
    logger: false,
  });
  const target = join(__dirname, '..', 'openapi.json');
  writeFileSync(target, `${JSON.stringify(buildOpenApi(app), null, 2)}\n`);
  await app.close();
};

void write();

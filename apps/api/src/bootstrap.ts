import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { configureHttp } from './common/http';
import type { Core } from './infra/core';
import { buildOpenApi } from './openapi';

/** The whole application, used by main and by the tests alike. */
export const createApp = async (core: Core): Promise<NestExpressApplication> => {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(core), {
    bodyParser: false,
    logger: core.env.LOG_LEVEL === 'silent' ? false : ['error', 'warn'],
    abortOnError: false,
  });
  configureHttp(app, core.env, core.logger, core.queries);
  SwaggerModule.setup('docs', app, buildOpenApi(app), { jsonDocumentUrl: 'docs/openapi.json' });
  await app.init();
  core.realtime.attach(app.getHttpServer());
  return app;
};

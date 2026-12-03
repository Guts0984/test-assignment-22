import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { loadEnv } from './config/env';
import { createContext } from './infra/context';

const bootstrap = async (): Promise<void> => {
  const context = createContext(loadEnv());
  const app = await NestFactory.createApplicationContext(AppModule.register(context));
  app.enableShutdownHooks();
  new Logger('worker').log('worker started');
};

void bootstrap();

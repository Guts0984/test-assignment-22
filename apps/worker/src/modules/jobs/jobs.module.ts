import {
  Inject,
  Module,
  type DynamicModule,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import type { Context } from '../../infra/context';
import { startJobs } from './runner';

const CONTEXT = Symbol('context');

@Module({})
export class JobsModule implements OnModuleInit, OnApplicationShutdown {
  private jobs: ReturnType<typeof startJobs> | undefined;

  constructor(@Inject(CONTEXT) private readonly context: Context) {}

  static register(context: Context): DynamicModule {
    return { module: JobsModule, providers: [{ provide: CONTEXT, useValue: context }] };
  }

  onModuleInit(): void {
    this.jobs = startJobs(this.context);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.jobs?.stop();
    await this.context.close();
  }
}

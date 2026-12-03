import { Module, type DynamicModule } from '@nestjs/common';
import type { Context } from './infra/context';
import { HealthModule } from './modules/health/health.module';
import { JobsModule } from './modules/jobs/jobs.module';

@Module({})
export class AppModule {
  static register(context: Context): DynamicModule {
    return {
      module: AppModule,
      imports: [HealthModule.register(context.env.HEARTBEAT_FILE), JobsModule.register(context)],
    };
  }
}

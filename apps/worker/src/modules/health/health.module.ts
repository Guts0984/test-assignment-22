import { writeFileSync } from 'node:fs';
import {
  Inject,
  Module,
  type DynamicModule,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { createHeartbeat } from './heartbeat';

const BEAT_MS = 5_000;
const PATH = Symbol('heartbeat-path');

@Module({})
export class HealthModule implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | undefined;

  constructor(@Inject(PATH) private readonly path: string) {}

  static register(path: string): DynamicModule {
    return { module: HealthModule, providers: [{ provide: PATH, useValue: path }] };
  }

  onModuleInit(): void {
    const heartbeat = createHeartbeat({
      write: (file, content) => writeFileSync(file, content),
      now: () => Date.now(),
      path: this.path,
    });
    heartbeat.beat();
    this.timer = setInterval(() => heartbeat.beat(), BEAT_MS);
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }
}

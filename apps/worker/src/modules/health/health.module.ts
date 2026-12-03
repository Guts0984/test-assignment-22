import { writeFileSync } from 'node:fs';
import { Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { createHeartbeat } from './heartbeat';

const BEAT_MS = 5_000;

@Module({})
export class HealthModule implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | undefined;
  private readonly heartbeat = createHeartbeat({
    write: (path, content) => writeFileSync(path, content),
    now: () => Date.now(),
    path: '/tmp/worker.heartbeat',
  });

  onModuleInit(): void {
    this.heartbeat.beat();
    this.timer = setInterval(() => this.heartbeat.beat(), BEAT_MS);
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }
}

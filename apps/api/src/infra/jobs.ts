// BullMQ only carries "there is work"; the work itself is rows in Postgres.
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import { JOB_QUEUE, type JobName } from '@kitty/shared/jobs';
import type { Logger } from '../common/logger';

export const createJobs = (deps: { redisUrl: string; prefix: string; logger: Logger }) => {
  const connection = new Redis(deps.redisUrl, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
  });
  connection.on('error', (e) => deps.logger.warn({ reason: e.message }, 'queue redis error'));
  const queue = new Queue(JOB_QUEUE, { connection, prefix: deps.prefix });
  queue.on('error', (e) => deps.logger.warn({ reason: e.message }, 'queue error'));

  /** Never fails the request: the reconciler picks up anything that was not enqueued. */
  const nudge = async (name: JobName, data: Record<string, string> = {}): Promise<void> => {
    if (connection.status !== 'ready') return;
    await queue
      .add(name, data, { removeOnComplete: true, removeOnFail: 100 })
      .catch((e: Error) => deps.logger.warn({ reason: e.message }, 'enqueue failed'));
  };

  return {
    nudge,
    pushesPending: async (count: number): Promise<void> => {
      if (count > 0) await nudge('push');
    },
    close: async (): Promise<void> => {
      await queue.close().catch(() => undefined);
      connection.disconnect();
    },
  };
};

export type Jobs = ReturnType<typeof createJobs>;

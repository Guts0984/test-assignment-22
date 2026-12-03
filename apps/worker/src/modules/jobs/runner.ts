// BullMQ carries "there is work"; the work is rows in Postgres. The reconciler asks for
// every kind of work on a timer, so losing all of Redis only delays it.
import { Queue, Worker } from 'bullmq';
import { JOB_QUEUE, type JobName } from '@kitty/shared/jobs';
import type { Context } from '../../infra/context';
import { processCleanup } from '../cleanup/process';
import { processPushes } from '../push/process';
import { processRates } from '../rates/process';
import { processReceipts } from '../receipts/process';

const handlers: Record<JobName, (context: Context) => Promise<void>> = {
  push: processPushes,
  receipts: processReceipts,
  rates: processRates,
  cleanup: processCleanup,
};

export const startJobs = (context: Context) => {
  const { env, redis, logger } = context;
  const options = { connection: redis, prefix: env.QUEUE_PREFIX };
  const queue = new Queue(JOB_QUEUE, options);
  const worker = new Worker(JOB_QUEUE, async (job) => handlers[job.name as JobName]?.(context), {
    ...options,
    concurrency: env.WORKER_CONCURRENCY,
  });
  const warn = (error: Error) => logger.warn({ reason: error.message }, 'job error');
  queue.on('error', warn);
  worker.on('error', warn);
  worker.on('failed', (_job, error) => warn(error));

  const reconcile = (): void => {
    for (const name of Object.keys(handlers)) {
      queue.add(name, {}, { removeOnComplete: true, removeOnFail: 100 }).catch(warn);
    }
  };
  reconcile();
  const timer = setInterval(reconcile, env.RECONCILE_INTERVAL_MS);

  return {
    stop: async (): Promise<void> => {
      clearInterval(timer);
      await worker.close();
      await queue.close();
    },
  };
};

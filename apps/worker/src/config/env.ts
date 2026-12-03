import { z } from 'zod';

const count = z.coerce.number().int().positive();

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('production'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info'),
  DATABASE_URL: z.url(),
  REDIS_URL: z.url(),
  RL_KEY_PREFIX: z.string().default('rl'),
  QUEUE_PREFIX: z.string().default('kitty'),
  RATES_URL: z.url().default('http://rates:4001'),
  PUSH_URL: z.url().default('http://push:4002'),
  PUSH_STUB_API_KEY: z.string().min(16),
  PUSH_GROUP_WINDOW_MS: count.default(60_000),
  PUSH_MAX_ATTEMPTS: count.default(8),
  RECONCILE_INTERVAL_MS: count.default(5_000),
  WORKER_CONCURRENCY: count.default(8),
  S3_ENDPOINT: z.url().default('http://minio:9000'),
  S3_REGION: z.string().default('us-east-1'),
  S3_BUCKET: z.string().min(3).default('receipts'),
  MINIO_ROOT_USER: z.string().min(3),
  MINIO_ROOT_PASSWORD: z.string().min(8),
  RECEIPT_MAX_BYTES: count.default(409_600),
  ORPHAN_RECEIPT_TTL_HOURS: count.default(24),
  HEARTBEAT_FILE: z.string().default('/tmp/worker.heartbeat'),
});

export type Env = Readonly<z.infer<typeof schema>>;

export const loadEnv = (source: Record<string, string | undefined> = process.env): Env => {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    process.stderr.write(`Invalid worker env:\n${z.prettifyError(parsed.error)}\n`);
    process.exit(1);
  }
  return Object.freeze(parsed.data);
};

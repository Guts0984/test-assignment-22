// pnpm perf:datagen: builds the perf data set and prints how long it took.
import { createDb } from '@kitty/db/client';
import { createStorage } from '@kitty/db/storage';
import { generate, newId, PERF_PASSWORD, SIZE } from './datagen.ts';
import { loadEnv } from './env.ts';

const env = loadEnv();
const db = createDb(env.DATABASE_URL);
const storage = createStorage({
  endpoint: env.S3_ENDPOINT,
  region: env.S3_REGION,
  bucket: env.S3_BUCKET,
  accessKey: env.MINIO_ROOT_USER,
  secretKey: env.MINIO_ROOT_PASSWORD,
});
const started = performance.now();
const world = await generate({ db, now: () => new Date(), newId, putReceipt: storage.put });
const seconds = (performance.now() - started) / 1000;
process.stdout.write(
  `${JSON.stringify({ ...SIZE, ...world, userIds: undefined, emails: undefined, password: PERF_PASSWORD, seconds })}\n`,
);
await db.$disconnect();
if (seconds > 10) process.exit(1);

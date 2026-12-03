// Container start: apply migrations, seed demo data, then run the api.
// `migrate deploy` takes its own advisory lock and the seed takes another, so two copies are safe.
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { createDb } from '@kitty/db/client';
import { createStorage } from '@kitty/db/storage';
import { httpRate, seed } from '@kitty/db/seed/seed';
import { loadEnv } from './config/env';

const prepare = async (): Promise<void> => {
  const env = loadEnv();
  if (env.MIGRATE_ON_START) {
    const cwd = join(dirname(require.resolve('@kitty/db/client')), '..');
    execFileSync(
      process.execPath,
      [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'],
      {
        cwd,
        stdio: 'inherit',
      },
    );
  }
  const storage = createStorage({
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    bucket: env.S3_BUCKET,
    accessKey: env.MINIO_ROOT_USER,
    secretKey: env.MINIO_ROOT_PASSWORD,
  });
  await storage.ensureBucket();
  if (env.SEED_ON_START) {
    const db = createDb(env.DATABASE_URL, { poolSize: 2 });
    try {
      const result = await seed(db, {
        now: () => new Date(),
        rate: httpRate(env.RATES_URL),
        putReceipt: storage.put,
      });
      process.stdout.write(`seed: ${result}\n`);
    } finally {
      await db.$disconnect();
    }
  }
};

void prepare().then(
  // Load the server only after the database is ready.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  () => require('./main'),
  (error: unknown) => {
    process.stderr.write(`startup failed: ${error instanceof Error ? error.message : 'unknown'}\n`);
    process.exit(1);
  },
);

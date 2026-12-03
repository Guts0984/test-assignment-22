// The perf runner reads the same root .env as compose and the tests.
import { resolve } from 'node:path';
import { z } from 'zod';

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  S3_ENDPOINT: z.url(),
  S3_REGION: z.string().default('us-east-1'),
  S3_BUCKET: z.string().default('receipts'),
  MINIO_ROOT_USER: z.string().min(3),
  MINIO_ROOT_PASSWORD: z.string().min(8),
  NGINX_HOST_PORT: z.coerce.number().int().default(8080),
  TOXIPROXY_HOST_PORT: z.coerce.number().int().default(18080),
  TOXIPROXY_API_PORT: z.coerce.number().int().default(8474),
});
export type PerfEnv = z.infer<typeof schema>;

export const loadEnv = () => {
  process.loadEnvFile(resolve(import.meta.dirname, '../../.env'));
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    process.stderr.write(`perf: bad .env\n${z.prettifyError(parsed.error)}\n`);
    process.exit(1);
  }
  return Object.freeze(parsed.data);
};

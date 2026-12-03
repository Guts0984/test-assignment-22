import { z } from 'zod';

const flag = z.enum(['true', 'false']).transform((value) => value === 'true');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('production'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info'),
  API_PORT: z.coerce.number().int().min(0).default(3000),
  DATABASE_URL: z.url(),
  RATES_URL: z.url().default('http://rates:4001'),
  MIGRATE_ON_START: flag.default(true),
  SEED_ON_START: flag.default(true),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  process.stderr.write(`Invalid api env:\n${z.prettifyError(parsed.error)}\n`);
  process.exit(1);
}

export type Env = z.infer<typeof schema>;
export const env: Readonly<Env> = Object.freeze(parsed.data);

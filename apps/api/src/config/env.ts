import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('production'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info'),
  API_PORT: z.coerce.number().int().min(0).default(3000),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  process.stderr.write(`Invalid api env:\n${z.prettifyError(parsed.error)}\n`);
  process.exit(1);
}

export type Env = z.infer<typeof schema>;
export const env: Readonly<Env> = Object.freeze(parsed.data);

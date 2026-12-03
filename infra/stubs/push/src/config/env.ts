import { z } from 'zod';

const schema = z.object({
  PUSH_PORT: z.coerce.number().int().positive().default(4002),
  PUSH_STUB_API_KEY: z.string().min(16),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info'),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  process.stderr.write(`Invalid push env: ${z.prettifyError(parsed.error)}\n`);
  process.exit(1);
}

export const env = Object.freeze(parsed.data);

import { z } from 'zod';

const schema = z.object({
  RATES_PORT: z.coerce.number().int().positive().default(4001),
  RATES_ADMIN_ENABLED: z.enum(['true', 'false']).default('false'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info'),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  process.stderr.write(`Invalid rates env: ${z.prettifyError(parsed.error)}\n`);
  process.exit(1);
}

export const env = Object.freeze(parsed.data);

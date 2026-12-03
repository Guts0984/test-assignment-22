import { readFileSync } from 'node:fs';
import { env } from './config/env.ts';
import { createRatesServer } from './server.ts';
import type { RateTable } from './table.ts';

const table = JSON.parse(
  readFileSync(new URL('../data/rates.json', import.meta.url), 'utf8'),
) as RateTable;

const server = createRatesServer({ table, adminEnabled: env.RATES_ADMIN_ENABLED === 'true' });
server.listen(env.RATES_PORT, () => {
  process.stdout.write(`rates stub listening on ${env.RATES_PORT}\n`);
});
process.on('SIGTERM', () => server.close(() => process.exit(0)));

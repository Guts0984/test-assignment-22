import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import { Pool, type PoolClient } from 'pg';

export type Db = PrismaClient;
export type Tx = Prisma.TransactionClient;
export { Prisma };

type Options = { readonly poolSize?: number; readonly onQuery?: () => void };

/** `onQuery` sees every SQL statement, which is how "queries per sync" is measured. */
const counted = (pool: Pool, onQuery: () => void): Pool => {
  pool.on('connect', (client: PoolClient) => {
    const original = client.query.bind(client) as (...args: unknown[]) => unknown;
    client.query = ((...args: unknown[]) => {
      onQuery();
      return original(...args);
    }) as PoolClient['query'];
  });
  return pool;
};

export const createDb = (url: string, options: Options = {}): Db => {
  const pool = new Pool({ connectionString: url, max: options.poolSize ?? 10 });
  // An idle connection killed by the server must not crash the process.
  pool.on('error', () => undefined);
  return new PrismaClient({
    adapter: new PrismaPg(options.onQuery ? counted(pool, options.onQuery) : pool, {
      disposeExternalPool: true,
    }),
    transactionOptions: { maxWait: 10_000, timeout: 30_000 },
  });
};

/** Converts a bigint column to a number, refusing values that would lose precision. */
export const toNumber = (value: bigint | number): number => {
  const result = Number(value);
  if (!Number.isSafeInteger(result)) throw new RangeError('integer out of safe range');
  return result;
};

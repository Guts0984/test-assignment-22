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

/** Runs one statement. A `name` prepares it once per connection and reuses the plan. */
export type Query = <T>(
  statement: { readonly name?: string; readonly text: string },
  values: readonly unknown[],
) => Promise<T[]>;

/** Plain pg for the hot sync path: no ORM layer between the request and the statement. */
export type Sql = {
  readonly query: Query;
  /** BEGIN, the work, COMMIT; ROLLBACK when the work throws. */
  readonly transaction: <T>(work: (query: Query) => Promise<T>) => Promise<T>;
};

const runner =
  (client: Pool | PoolClient): Query =>
  async <T>(
    statement: { readonly name?: string; readonly text: string },
    values: readonly unknown[],
  ) =>
    (await client.query({ ...statement, values: [...values] })).rows as T[];

const createSql = (pool: Pool): Sql => ({
  query: runner(pool),
  transaction: async (work) => {
    const client = await pool.connect();
    let broken: Error | undefined;
    try {
      await client.query('BEGIN');
      const result = await work(runner(client));
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch((rollback: Error) => {
        broken = rollback;
      });
      throw error;
    } finally {
      // A connection that could not roll back is closed instead of reused.
      client.release(broken);
    }
  },
});

/** Prisma and plain pg on one pool, so both count against the same connection limit. */
export const openDatabase = (url: string, options: Options = {}): { db: Db; sql: Sql } => {
  const pool = new Pool({ connectionString: url, max: options.poolSize ?? 10 });
  // An idle connection killed by the server must not crash the process.
  pool.on('error', () => undefined);
  const shared = options.onQuery ? counted(pool, options.onQuery) : pool;
  const db = new PrismaClient({
    adapter: new PrismaPg(shared, { disposeExternalPool: true }),
    transactionOptions: { maxWait: 10_000, timeout: 30_000 },
  });
  return { db, sql: createSql(shared) };
};

export const createDb = (url: string, options: Options = {}): Db => openDatabase(url, options).db;

/** Converts a bigint column to a number, refusing values that would lose precision. */
export const toNumber = (value: bigint | number): number => {
  const result = Number(value);
  if (!Number.isSafeInteger(result)) throw new RangeError('integer out of safe range');
  return result;
};

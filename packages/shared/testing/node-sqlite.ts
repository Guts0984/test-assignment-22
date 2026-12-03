// SQLite port on node:sqlite, for tests and the simulated device. The phone uses op-sqlite.
import { DatabaseSync } from 'node:sqlite';
import type { Row, Sql, SqlPort, SqlValue } from '../src/sync/local/port';

export type NodeSqlite = SqlPort & { readonly close: () => void };

export const createNodeSqlite = (path = ':memory:'): NodeSqlite => {
  const db = new DatabaseSync(path);
  const sql: Sql = {
    query: async (text: string, params: readonly SqlValue[] = []) =>
      db.prepare(text).all(...params) as unknown as Row[],
    run: async (text: string, params: readonly SqlValue[] = []) => {
      db.prepare(text).run(...params);
    },
  };
  let queue: Promise<unknown> = Promise.resolve();
  return {
    ...sql,
    transaction: <T>(work: (tx: Sql) => Promise<T>): Promise<T> => {
      const result = queue.then(async () => {
        db.exec('BEGIN IMMEDIATE');
        try {
          const value = await work(sql);
          db.exec('COMMIT');
          return value;
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
      });
      queue = result.catch(() => undefined);
      return result;
    },
    close: () => db.close(),
  };
};

// One SQLite connection shared by the UI and the sync engine. Statements are serialized so
// nothing runs inside another caller's transaction, and every write announces itself.
import type { Row, Sql, SqlPort, SqlValue } from '@kitty/shared/sync/local/port';

export type Driver = (sql: string, params: readonly SqlValue[]) => Promise<readonly Row[]>;

export type AppDb = SqlPort & {
  /** Called after writes are committed. Returns an unsubscribe function. */
  readonly subscribe: (listener: () => void) => () => void;
};

export const createAppDb = (driver: Driver): AppDb => {
  const listeners = new Set<() => void>();
  let tail: Promise<unknown> = Promise.resolve();
  let announced = false;

  const exclusive = <T>(work: () => Promise<T>): Promise<T> => {
    const next = tail.then(work, work);
    tail = next.catch(() => undefined);
    return next;
  };
  const changed = (): void => {
    if (announced) return;
    announced = true;
    queueMicrotask(() => {
      announced = false;
      listeners.forEach((listener) => listener());
    });
  };
  const raw: Sql = {
    query: (sql, params = []) => driver(sql, params),
    run: async (sql, params = []) => {
      await driver(sql, params);
    },
  };

  return {
    query: (sql, params) => exclusive(() => raw.query(sql, params)),
    run: (sql, params) => exclusive(() => raw.run(sql, params)).then(changed),
    transaction: (work) =>
      exclusive(async () => {
        await raw.run('BEGIN IMMEDIATE');
        try {
          const result = await work(raw);
          await raw.run('COMMIT');
          return result;
        } catch (error) {
          await raw.run('ROLLBACK');
          throw error;
        }
      }).then((result) => {
        changed();
        return result;
      }),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
};

// One SQLite connection shared by the UI and the sync engine. Statements are serialized so
// nothing runs inside another caller's transaction, and every write announces itself.
import type { Row, Sql, SqlPort, SqlValue } from '@kitty/shared/sync/local/port';

export type Driver = (sql: string, params: readonly SqlValue[]) => Promise<readonly Row[]>;

export type AppDb = SqlPort & {
  /**
   * The same database for reads that can wait (a whole group's list): they start only when no
   * write or short read is queued, so a person never waits for a long read queued before theirs.
   */
  readonly background: Sql;
  /**
   * Called after writes are committed, with the tables they wrote ('*' when a statement's table
   * is unknown). Returns an unsubscribe function.
   */
  readonly subscribe: (listener: (tables: ReadonlySet<string>) => void) => () => void;
};

const WRITE =
  /^\s*(?:INSERT(?:\s+OR\s+\w+)?\s+INTO|REPLACE\s+INTO|UPDATE(?:\s+OR\s+\w+)?|DELETE\s+FROM)\s+(\w+)/i;
const READ = /^\s*(?:SELECT|WITH|BEGIN|COMMIT|ROLLBACK|PRAGMA\s+\w+\s*$)/i;

/** The table a statement writes, '*' for any other write, undefined for a read. */
export const writtenTable = (sql: string): string | undefined =>
  WRITE.exec(sql)?.[1]?.toLowerCase() ?? (READ.test(sql) ? undefined : '*');

type Lane = 'now' | 'later';
type Task = {
  readonly work: (sql: Sql) => Promise<unknown>;
  readonly done: (value: unknown) => void;
  readonly fail: (error: unknown) => void;
};

export const createAppDb = (driver: Driver): AppDb => {
  const listeners = new Set<(tables: ReadonlySet<string>) => void>();
  const queued: Record<Lane, Task[]> = { now: [], later: [] };
  let busy = false;
  let waiting = false;

  /** The connection as one task sees it: every table it writes is noted. */
  const tracked = (tables: Set<string>): Sql => {
    const note = (sql: string): void => {
      const table = writtenTable(sql);
      if (table) tables.add(table);
    };
    return {
      query: (sql, params = []) => {
        note(sql);
        return driver(sql, params);
      },
      run: async (sql, params = []) => {
        note(sql);
        await driver(sql, params);
      },
    };
  };
  const announce = (tables: ReadonlySet<string>): void => {
    if (tables.size > 0) queueMicrotask(() => listeners.forEach((listener) => listener(tables)));
  };

  const start = (next: Task | undefined): void => {
    if (!next) return;
    busy = true;
    const tables = new Set<string>();
    void next
      .work(tracked(tables))
      .then((value) => {
        // Only a task that succeeded committed what it wrote.
        announce(tables);
        next.done(value);
      }, next.fail)
      .finally(() => {
        busy = false;
        pump();
      });
  };
  /** Without waiting: the next task of either lane, if nothing runs. */
  const pumpAny = (): void => {
    if (!busy) start(queued.now.shift() ?? queued.later.shift());
  };
  const pump = (): void => {
    if (busy) return;
    const now = queued.now.shift();
    if (!now && queued.later.length > 0 && !waiting) {
      // A caller awaiting its previous statement queues its next one a few microtasks later: the
      // background lane waits a macrotask, so a series of short reads is never split by a long one.
      waiting = true;
      setTimeout(() => {
        waiting = false;
        pumpAny();
      }, 0);
      return;
    }
    start(now);
  };
  // One statement or transaction at a time, so nothing runs inside another caller's transaction.
  const exclusive = <T>(work: (sql: Sql) => Promise<T>, lane: Lane = 'now'): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      queued[lane].push({ work, done: (value) => resolve(value as T), fail: reject });
      pump();
    });

  return {
    background: {
      query: (sql, params) => exclusive((db) => db.query(sql, params), 'later'),
      run: (sql, params) => exclusive((db) => db.run(sql, params), 'later'),
    },
    query: (sql, params) => exclusive((db) => db.query(sql, params)),
    run: (sql, params) => exclusive((db) => db.run(sql, params)),
    transaction: (work) =>
      exclusive(async (db) => {
        await db.run('BEGIN IMMEDIATE');
        try {
          const result = await work(db);
          await db.run('COMMIT');
          return result;
        } catch (error) {
          await db.run('ROLLBACK');
          throw error;
        }
      }),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
};

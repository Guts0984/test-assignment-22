// What a local write does to the screens: the small queries read SQLite again first, and the
// whole-group lists only when a table they read was written.
import type { Query, QueryClient } from '@tanstack/react-query';

/** Queries that read a whole group's rows, with the tables they read. */
const BIG: Readonly<Record<string, readonly string[]>> = {
  expenses: ['expenses', 'conflicts'],
  history: ['history'],
};
const bigTables = (query: Query): readonly string[] | undefined => BIG[String(query.queryKey[0])];

/**
 * Returns the function to call after every committed write, with the tables it wrote.
 * `smallDone` runs once the small queries have read again: a deferred sync starts there. A refresh
 * is never restarted halfway: writes during one schedule exactly one more, for all their tables,
 * so the last state is always read.
 */
export const createRefresher = (
  client: QueryClient,
  smallDone: () => void = () => undefined,
  /**
   * The whole-group lists wait this long after the small queries: a screen's follow-up reads
   * (fresh balances after a save) then run before a 5 000-row list takes the database.
   */
  bigDelayMs = 100,
) => {
  let running = false;
  let pending = new Set<string>();
  const once = async (tables: ReadonlySet<string>): Promise<void> => {
    const keep = { cancelRefetch: false };
    const touched = (query: Query): boolean =>
      tables.has('*') || (bigTables(query) ?? []).some((table) => tables.has(table));
    await client.invalidateQueries({ predicate: (q) => !bigTables(q) }, keep).finally(smallDone);
    if (bigDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, bigDelayMs));
    await client.invalidateQueries({ predicate: (q) => !!bigTables(q) && touched(q) }, keep);
  };
  const run = (): void => {
    running = true;
    const tables = pending;
    pending = new Set();
    void once(tables)
      .catch(() => undefined)
      .then(() => {
        running = false;
        if (pending.size > 0) run();
      });
  };
  return (tables: ReadonlySet<string>): void => {
    tables.forEach((table) => pending.add(table));
    if (!running) run();
  };
};

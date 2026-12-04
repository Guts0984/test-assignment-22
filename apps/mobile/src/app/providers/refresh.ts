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
 * Returns the function to call after every committed write, with the tables it wrote. A refresh
 * is never restarted halfway: writes during one schedule exactly one more, for all their tables,
 * so the last state is always read.
 */
export const createRefresher = (client: QueryClient) => {
  let running = false;
  let pending = new Set<string>();
  const once = async (tables: ReadonlySet<string>): Promise<void> => {
    const keep = { cancelRefetch: false };
    const touched = (query: Query): boolean =>
      tables.has('*') || (bigTables(query) ?? []).some((table) => tables.has(table));
    await client.invalidateQueries({ predicate: (q) => !bigTables(q) }, keep);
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

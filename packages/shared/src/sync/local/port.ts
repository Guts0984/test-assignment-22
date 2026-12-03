/** Minimal SQLite port: op-sqlite on the phone, node:sqlite in tests and the simulated device. */
export type SqlValue = string | number | null;
export type Row = Readonly<Record<string, SqlValue>>;

export type Sql = {
  readonly query: (sql: string, params?: readonly SqlValue[]) => Promise<readonly Row[]>;
  readonly run: (sql: string, params?: readonly SqlValue[]) => Promise<void>;
};

export type SqlPort = Sql & {
  /** Serializable: either every statement of `work` is persisted or none is. */
  readonly transaction: <T>(work: (tx: Sql) => Promise<T>) => Promise<T>;
};

export type Deps = {
  readonly db: SqlPort;
  readonly now: () => Date;
  readonly newId: () => string;
};

export const text = (row: Row | undefined, key: string): string => String(row?.[key] ?? '');
export const int = (row: Row | undefined, key: string): number => Number(row?.[key] ?? 0);
export const nullable = (row: Row | undefined, key: string): string | null => {
  const value = row?.[key];
  return value === null || value === undefined ? null : String(value);
};

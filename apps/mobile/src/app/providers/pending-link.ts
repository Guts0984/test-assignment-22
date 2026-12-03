// A link opened before signing in is remembered and followed afterwards.
import { text } from '@kitty/shared/sync/local/port';
import type { Sql } from '@kitty/shared/sync/local/port';

export const rememberLink = (db: Sql, path: string): Promise<void> =>
  db.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('pending_link', ?)", [path]);

export const takeLink = async (db: Sql): Promise<string | undefined> => {
  const [row] = await db.query("SELECT value FROM meta WHERE key = 'pending_link'");
  await db.run("DELETE FROM meta WHERE key = 'pending_link'");
  return row ? text(row, 'value') : undefined;
};

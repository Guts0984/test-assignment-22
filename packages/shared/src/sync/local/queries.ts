import { settleUp, type Transfer } from '../../money/settle-up';
import { int, text, type Sql } from './port';

export const readBalances = async (db: Sql, groupId: string): Promise<Map<string, number>> => {
  const rows = await db.query(
    'SELECT user_id, net_minor FROM balances WHERE group_id = ? ORDER BY user_id',
    [groupId],
  );
  return new Map(rows.map((r) => [text(r, 'user_id'), int(r, 'net_minor')]));
};

export const readTransfers = async (db: Sql, groupId: string): Promise<readonly Transfer[]> =>
  settleUp(await readBalances(db, groupId));

export const pendingCount = async (db: Sql): Promise<number> =>
  int((await db.query('SELECT count(*) AS n FROM outbox'))[0], 'n');

export const setUser = async (db: Sql, userId: string): Promise<void> =>
  db.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('user_id', ?)", [userId]);

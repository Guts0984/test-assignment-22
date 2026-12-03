import { effectDelta } from '../../money/balances';
import type { Effect } from '../../money/effect';
import { int, text, type Sql } from './port';

export const readEffect = async (tx: Sql, sourceId: string): Promise<Effect> => {
  const rows = await tx.query('SELECT user_id, net_minor FROM ledger WHERE source_id = ?', [
    sourceId,
  ]);
  return new Map(rows.map((r) => [text(r, 'user_id'), int(r, 'net_minor')]));
};

/**
 * Replaces the effect of one expense or settlement and moves only the affected balances.
 * The group is never recomputed.
 */
export const writeEffect = async (
  tx: Sql,
  groupId: string,
  sourceId: string,
  next: Effect | undefined,
): Promise<void> => {
  const previous = await readEffect(tx, sourceId);
  for (const [userId, delta] of effectDelta(previous, next)) {
    await tx.run(
      `INSERT INTO balances (group_id, user_id, net_minor) VALUES (?, ?, ?)
       ON CONFLICT (group_id, user_id) DO UPDATE SET net_minor = net_minor + excluded.net_minor`,
      [groupId, userId, delta],
    );
  }
  await tx.run('DELETE FROM ledger WHERE source_id = ?', [sourceId]);
  for (const [userId, value] of next ?? []) {
    await tx.run(
      'INSERT INTO ledger (source_id, group_id, user_id, net_minor) VALUES (?, ?, ?, ?)',
      [sourceId, groupId, userId, value],
    );
  }
};

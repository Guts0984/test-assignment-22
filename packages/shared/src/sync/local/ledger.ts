import { effectDelta } from '../../money/balances';
import type { Effect } from '../../money/effect';
import { int, text, type Sql } from './port';

export type EffectChange = {
  readonly groupId: string;
  readonly sourceId: string;
  readonly next: Effect | undefined;
};

/** `IN (…)` over a JSON array: one statement whatever the number of ids. */
export const IDS = 'SELECT value FROM json_each(?)';

export const readEffect = async (tx: Sql, sourceId: string): Promise<Effect> => {
  const rows = await tx.query('SELECT user_id, net_minor FROM ledger WHERE source_id = ?', [
    sourceId,
  ]);
  return new Map(rows.map((r) => [text(r, 'user_id'), int(r, 'net_minor')]));
};

/**
 * Replaces the effects of many expenses or settlements and moves only the affected balances.
 * The group is never recomputed, and the number of statements does not depend on the count.
 */
/** Each source at most once per call (callers pass distinct ids). */
export const writeEffects = async (tx: Sql, changes: readonly EffectChange[]): Promise<void> => {
  if (changes.length === 0) return;
  const sourceIds = changes.map((c) => c.sourceId);
  const rows = await tx.query(
    `SELECT source_id, user_id, net_minor FROM ledger WHERE source_id IN (${IDS})`,
    [JSON.stringify(sourceIds)],
  );
  const previous = new Map<string, Map<string, number>>();
  for (const r of rows) {
    const source = text(r, 'source_id');
    const effect = previous.get(source) ?? new Map<string, number>();
    effect.set(text(r, 'user_id'), int(r, 'net_minor'));
    previous.set(source, effect);
  }
  // Every (group, member) a change moved, even if the moves cancel out: as one by one would.
  const deltas = new Map<string, [string, string, number]>();
  for (const { groupId, sourceId, next } of changes) {
    for (const [userId, delta] of effectDelta(previous.get(sourceId), next)) {
      const key = `${groupId}\u0000${userId}`;
      deltas.set(key, [groupId, userId, (deltas.get(key)?.[2] ?? 0) + delta]);
    }
  }
  if (deltas.size > 0) {
    await tx.run(
      `INSERT INTO balances (group_id, user_id, net_minor)
       SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]')
         FROM json_each(?) WHERE true
       ON CONFLICT (group_id, user_id) DO UPDATE SET net_minor = net_minor + excluded.net_minor`,
      [JSON.stringify([...deltas.values()])],
    );
  }
  await tx.run(`DELETE FROM ledger WHERE source_id IN (${IDS})`, [JSON.stringify(sourceIds)]);
  const entries = changes.flatMap(({ groupId, sourceId, next }) =>
    [...(next ?? [])].map(([userId, value]) => [sourceId, groupId, userId, value]),
  );
  if (entries.length > 0) {
    await tx.run(
      `INSERT INTO ledger (source_id, group_id, user_id, net_minor)
       SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'),
              json_extract(value, '$[2]'), json_extract(value, '$[3]')
         FROM json_each(?)`,
      [JSON.stringify(entries)],
    );
  }
};

export const writeEffect = (
  tx: Sql,
  groupId: string,
  sourceId: string,
  next: Effect | undefined,
): Promise<void> => writeEffects(tx, [{ groupId, sourceId, next }]);

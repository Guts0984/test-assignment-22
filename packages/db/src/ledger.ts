// Balanced ledger entries and incremental balances, four statements for any number of changes.
import type { Effect } from '@kitty/shared/money/effect';
import type { Tx } from './client';

export type LedgerChange = {
  readonly sourceId: string;
  readonly groupId: string;
  /** Undefined removes the effect (deleted, or its rate is still pending). */
  readonly effect: Effect | undefined;
};

export const writeLedger = async (tx: Tx, changes: readonly LedgerChange[]): Promise<void> => {
  if (changes.length === 0) return;
  const sources = changes.map((c) => c.sourceId);
  const rows = changes.flatMap((c) =>
    [...(c.effect ?? [])].map(([userId, net]) => ({
      source_id: c.sourceId,
      user_id: userId,
      group_id: c.groupId,
      net_minor: String(net),
    })),
  );
  // Balances move by (new - old) of the touched sources only: the group is never recomputed.
  await tx.$executeRaw`
    WITH old AS (
      SELECT group_id, user_id, -net_minor AS delta FROM ledger_entries
       WHERE source_id = ANY(${sources}::uuid[])
    ), new AS (
      SELECT group_id, user_id, net_minor AS delta
        FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
          AS r(group_id uuid, user_id uuid, net_minor bigint)
    ), deltas AS (
      SELECT group_id, user_id, sum(delta)::bigint AS delta
        FROM (SELECT * FROM old UNION ALL SELECT * FROM new) AS parts
       GROUP BY group_id, user_id HAVING sum(delta) <> 0
    )
    INSERT INTO member_balances (group_id, user_id, net_minor)
    SELECT group_id, user_id, delta FROM deltas ORDER BY group_id, user_id
    ON CONFLICT (group_id, user_id)
      DO UPDATE SET net_minor = member_balances.net_minor + EXCLUDED.net_minor`;
  await tx.$executeRaw`DELETE FROM ledger_entries WHERE source_id = ANY(${sources}::uuid[])`;
  if (rows.length === 0) return;
  await tx.$executeRaw`
    INSERT INTO ledger_entries (source_id, user_id, group_id, net_minor)
    SELECT source_id, user_id, group_id, net_minor
      FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
        AS r(source_id uuid, user_id uuid, group_id uuid, net_minor bigint)`;
};

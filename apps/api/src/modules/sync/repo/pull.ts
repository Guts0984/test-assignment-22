// "Changes after N" per group, read from one consistent snapshot.
import { Prisma, toNumber, type Db, type Tx } from '@kitty/db/client';
import {
  expenseRecord,
  settlementRecord,
  type ExpenseRow,
  type SettlementRow,
} from '@kitty/db/records';
import type { HistoryRecord, PullResponse, Snapshot } from '@kitty/shared/sync/protocol';
import { loadGroups } from '../../groups/repo';

type HistoryRow = {
  id: bigint;
  group_id: string;
  entity_id: string;
  entity_type: HistoryRecord['entityType'];
  action: HistoryRecord['action'];
  actor_id: string;
  at: Date;
  version: bigint;
  changes: HistoryRecord['changes'];
};

const historyRecord = (row: HistoryRow): HistoryRecord => ({
  id: String(row.id),
  groupId: row.group_id,
  entityId: row.entity_id,
  entityType: row.entity_type,
  action: row.action,
  actorId: row.actor_id,
  at: row.at.toISOString(),
  version: toNumber(row.version),
  changes: row.changes,
});

export const pull = (
  db: Db,
  userId: string,
  cursors: Record<string, number>,
): Promise<PullResponse> =>
  db.$transaction(
    async (tx) => {
      const mine = await tx.$queryRaw<{ id: string; version: bigint }[]>`
        SELECT g.id, g.version FROM group_members m JOIN groups g ON g.id = m.group_id
         WHERE m.user_id = ${userId}::uuid AND m.removed_at IS NULL`;
      const allowed = new Set(mine.map((g) => g.id));
      const changed = mine.filter((g) => toNumber(g.version) > (cursors[g.id] ?? 0));
      const since = JSON.stringify(changed.map((g) => ({ id: g.id, since: cursors[g.id] ?? 0 })));
      const source = Prisma.sql`jsonb_to_recordset(${since}::jsonb) AS c(id uuid, since bigint)`;
      // A device with nothing yet has no use for tombstones.
      const expenses = await tx.$queryRaw<ExpenseRow[]>`
        SELECT e.* FROM ${source} JOIN expenses e ON e.group_id = c.id AND e.version > c.since
         WHERE c.since > 0 OR e.deleted_at IS NULL`;
      const settlements = await tx.$queryRaw<SettlementRow[]>`
        SELECT s.* FROM ${source} JOIN settlements s ON s.group_id = c.id AND s.version > c.since
         WHERE c.since > 0 OR s.deleted_at IS NULL`;
      const history = await tx.$queryRaw<HistoryRow[]>`
        SELECT h.* FROM ${source} JOIN history h ON h.group_id = c.id AND h.version > c.since
         ORDER BY h.id`;
      return {
        groups: await loadGroups(
          tx,
          changed.map((g) => g.id),
        ),
        expenses: expenses.map(expenseRecord),
        settlements: settlements.map(settlementRecord),
        history: history.map(historyRecord),
        revokedGroupIds: Object.keys(cursors).filter((id) => !allowed.has(id)),
        cursors: Object.fromEntries(mine.map((g) => [g.id, toNumber(g.version)])),
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );

/** Current state of the entities a push touched, only for groups the user may see. */
export const snapshotOf = async (
  db: Db | Tx,
  userId: string,
  touched: { groupIds: string[]; expenseIds: string[]; settlementIds: string[] },
): Promise<Snapshot> => {
  const mine = await db.groupMember.findMany({
    where: { userId, removedAt: null, groupId: { in: touched.groupIds } },
  });
  const allowed = mine.map((m) => m.groupId);
  const expenses = await db.$queryRaw<ExpenseRow[]>`
    SELECT * FROM expenses WHERE id = ANY(${touched.expenseIds}::uuid[])
       AND group_id = ANY(${allowed}::uuid[])`;
  const settlements = await db.$queryRaw<SettlementRow[]>`
    SELECT * FROM settlements WHERE id = ANY(${touched.settlementIds}::uuid[])
       AND group_id = ANY(${allowed}::uuid[])`;
  return {
    groups: await loadGroups(db, allowed),
    expenses: expenses.map(expenseRecord),
    settlements: settlements.map(settlementRecord),
    history: [],
  };
};

// "Changes after N" per group in one statement: one statement reads one consistent snapshot,
// so it needs no transaction, and Postgres builds the JSON.
import { toNumber, type Db, type Query, type Tx } from '@kitty/db/client';
import {
  expenseRecord,
  settlementRecord,
  type ExpenseRow,
  type SettlementRow,
} from '@kitty/db/records';
import type {
  ExpenseRecord,
  HistoryRecord,
  PullResponse,
  SettlementRecord,
  Snapshot,
} from '@kitty/shared/sync/protocol';
import { loadGroups } from '../../groups/repo';
import type { Batch, ExpenseState, SettlementState } from '../domain/state';
import {
  EXPENSE_JSON,
  SETTLEMENT_JSON,
  expenseRow,
  groupRecord,
  groupsJson,
  settlementRow,
  type ExpenseJson,
  type GroupJson,
  type SettlementJson,
} from './json';
import type { LoadedBatch } from './load';

// Per group through its (group_id, version) index. The planner cannot size a JSON function,
// so a plain join scanned the whole table for every pull (EXPLAIN ANALYZE: 157 000 rows read
// per pull, the server's bottleneck under 200 devices). OFFSET 0 keeps each lateral subquery
// a separate index lookup. A device with nothing yet has no use for tombstones.
const PULL = {
  name: 'sync_pull',
  text: `WITH mine AS (
    SELECT g.id, g.version FROM group_members m JOIN groups g ON g.id = m.group_id
     WHERE m.user_id = $1::uuid AND m.removed_at IS NULL
  ), c AS (
    SELECT id, since FROM (
      SELECT id, version, COALESCE(($2::jsonb ->> id::text)::bigint, 0) AS since FROM mine) s
     WHERE version > since
  )
  SELECT
    (SELECT COALESCE(json_object_agg(id, version::text), '{}') FROM mine) AS mine,
    ${groupsJson('ARRAY(SELECT id FROM c)')} AS groups,
    (SELECT COALESCE(json_agg(e.j), '[]') FROM c CROSS JOIN LATERAL (
       SELECT ${EXPENSE_JSON} AS j FROM expenses x
        WHERE x.group_id = c.id AND x.version > c.since
          AND (c.since > 0 OR x.deleted_at IS NULL) OFFSET 0) e) AS expenses,
    (SELECT COALESCE(json_agg(s.j), '[]') FROM c CROSS JOIN LATERAL (
       SELECT ${SETTLEMENT_JSON} AS j FROM settlements x
        WHERE x.group_id = c.id AND x.version > c.since
          AND (c.since > 0 OR x.deleted_at IS NULL) OFFSET 0) s) AS settlements,
    (SELECT COALESCE(json_agg(h.j ORDER BY h.id), '[]') FROM c CROSS JOIN LATERAL (
       SELECT x.id, json_build_object('id', x.id::text, 'groupId', x.group_id,
           'entityId', x.entity_id, 'entityType', x.entity_type, 'action', x.action,
           'actorId', x.actor_id, 'at', x.at, 'version', x.version::text,
           'changes', x.changes) AS j
         FROM history x WHERE x.group_id = c.id AND x.version > c.since OFFSET 0) h) AS history`,
};

type HistoryJson = Omit<HistoryRecord, 'version'> & { version: string };
type Pulled = {
  mine: Record<string, string>;
  groups: GroupJson[];
  expenses: ExpenseJson[];
  settlements: SettlementJson[];
  history: HistoryJson[];
};

const version = (value: string): number => toNumber(BigInt(value));

export const pull = async (
  query: Query,
  userId: string,
  cursors: Record<string, number>,
): Promise<PullResponse> => {
  const [row] = await query<Pulled>(PULL, [userId, JSON.stringify(cursors)]);
  if (!row) throw new Error('sync: the pull statement returned no row');
  return {
    groups: row.groups.map(groupRecord),
    expenses: row.expenses.map((j) => expenseRecord(expenseRow(j))),
    settlements: row.settlements.map((j) => settlementRecord(settlementRow(j))),
    history: row.history.map((h) => ({
      ...h,
      at: new Date(h.at).toISOString(),
      version: version(h.version),
    })),
    revokedGroupIds: Object.keys(cursors).filter((id) => !(id in row.mine)),
    cursors: Object.fromEntries(Object.entries(row.mine).map(([id, v]) => [id, version(v)])),
  };
};

const expenseOf = (e: ExpenseState): ExpenseRecord => ({
  id: e.id,
  groupId: e.groupId,
  data: e.data,
  createdBy: e.createdBy,
  createdAt: e.createdAt.toISOString(),
  version: e.version,
  fieldVersions: Object.fromEntries(
    Object.entries(e.stamps).map(([field, stamp]) => [field, stamp?.v ?? 0]),
  ),
  fx: e.fx,
  deletedAt: e.deletedAt?.toISOString() ?? null,
});

const settlementOf = (s: SettlementState): SettlementRecord => ({
  id: s.id,
  groupId: s.groupId,
  from: s.from,
  to: s.to,
  amountMinor: s.amountMinor,
  createdBy: s.createdBy,
  createdAt: s.createdAt.toISOString(),
  version: s.version,
  deletedAt: s.deletedAt?.toISOString() ?? null,
});

export type Touched = { groupIds: string[]; expenseIds: string[]; settlementIds: string[] };

/**
 * The state a push just committed, built from the batch itself. Only when the batch did not
 * add members (a new group): then the stored group records are out of date.
 */
export const snapshotFromBatch = (
  batch: Batch,
  records: LoadedBatch['records'],
  touched: Touched,
): Snapshot | undefined => {
  if (batch.newMembers.length > 0) return undefined;
  const allowed = new Set(
    [...batch.groups]
      .filter(([, g]) => g.members.get(batch.userId)?.removed === false)
      .map(([id]) => id),
  );
  const pick = <T extends { groupId: string }>(ids: string[], from: Map<string, T>): T[] =>
    [...new Set(ids)].flatMap((id) => {
      const found = from.get(id);
      return found && allowed.has(found.groupId) ? [found] : [];
    });
  return {
    groups: [...allowed].flatMap((id) => {
      const record = records.get(id);
      const state = batch.groups.get(id);
      return record && state ? [{ ...record, version: state.version }] : [];
    }),
    expenses: pick(touched.expenseIds, batch.expenses).map(expenseOf),
    settlements: pick(touched.settlementIds, batch.settlements).map(settlementOf),
    history: [],
  };
};

/** Current state of the entities a push touched, read back, only for groups the user may see. */
export const snapshotOf = async (
  db: Db | Tx,
  userId: string,
  touched: Touched,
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

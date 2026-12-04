// Two statements load everything a batch of any size needs: the group locks, then one read
// that returns every row as JSON. The read comes after the locks, so it sees whatever a
// parallel batch on the same groups committed while this one waited.
import { toNumber, type Query } from '@kitty/db/client';
import { dataOf, fxOf } from '@kitty/db/records';
import type { Currency } from '@kitty/shared/money/currency';
import type { GroupRecord, Mutation } from '@kitty/shared/sync/protocol';
import type { Batch, Outcome } from '../domain/state';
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

export type Stored = {
  mutation_id: string;
  user_id: string;
  payload_hash: string;
  result: Outcome;
};

const PROCESSED = {
  name: 'sync_processed',
  text: `SELECT mutation_id, user_id, payload_hash, result FROM processed_mutations
          WHERE mutation_id = ANY($1::uuid[])`,
};

export const findProcessed = async (
  query: Query,
  ids: readonly string[],
): Promise<Map<string, Stored>> =>
  new Map((await query<Stored>(PROCESSED, [ids])).map((r) => [r.mutation_id, r]));

const INSERT_GROUPS = {
  name: 'sync_insert_groups',
  text: `INSERT INTO groups (id, name, base_currency, owner_id, version)
         SELECT id, name, base, $2::uuid, 0
           FROM jsonb_to_recordset($1::jsonb) AS r(id uuid, name text, base text)
         ON CONFLICT (id) DO NOTHING RETURNING id`,
};

export const insertNewGroups = async (
  query: Query,
  userId: string,
  creates: readonly Extract<Mutation, { type: 'group.create' }>[],
): Promise<Set<string>> => {
  if (creates.length === 0) return new Set();
  const rows = creates.map((c) => ({ id: c.groupId, name: c.name, base: c.baseCurrency }));
  const inserted = await query<{ id: string }>(INSERT_GROUPS, [JSON.stringify(rows), userId]);
  return new Set(inserted.map((r) => r.id));
};

/** In id order: concurrent batches serialize without deadlocking. */
const LOCK = {
  name: 'sync_lock_groups',
  text: `SELECT id FROM groups WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`,
};

const LOAD = {
  name: 'sync_load',
  text: `SELECT ${groupsJson('$1::uuid[]')} AS groups,
    (SELECT COALESCE(json_agg(json_build_object('mutation_id', p.mutation_id,
        'user_id', p.user_id, 'payload_hash', p.payload_hash, 'result', p.result)), '[]')
       FROM processed_mutations p WHERE p.mutation_id = ANY($2::uuid[])) AS processed,
    (SELECT COALESCE(json_agg(${EXPENSE_JSON}), '[]')
       FROM expenses x WHERE x.id = ANY($3::uuid[])) AS expenses,
    (SELECT COALESCE(json_agg(${SETTLEMENT_JSON}), '[]')
       FROM settlements x WHERE x.id = ANY($4::uuid[])) AS settlements,
    (SELECT COALESCE(json_agg(json_build_object('id', r.id, 'group_id', r.group_id)), '[]')
       FROM receipts r WHERE r.id = ANY($5::uuid[]) AND r.status <> 'rejected') AS receipts`,
};

type Loaded = {
  groups: GroupJson[];
  processed: Stored[];
  expenses: ExpenseJson[];
  settlements: SettlementJson[];
  receipts: { id: string; group_id: string }[];
};

export type LoadedBatch = Pick<Batch, 'groups' | 'expenses' | 'settlements' | 'receipts'> & {
  /** The groups as stored before this batch, with member names, for the push snapshot. */
  readonly records: ReadonlyMap<string, GroupRecord>;
  readonly processed: Map<string, Stored>;
};

const receiptIdOf = (m: Mutation): string[] => {
  if (m.type === 'expense.create') return m.data.receiptId ? [m.data.receiptId] : [];
  if (m.type === 'expense.update') return m.changes.receiptId ? [m.changes.receiptId] : [];
  return [];
};

export const lockAndLoad = async (
  query: Query,
  itemIds: readonly string[],
  mutations: readonly Mutation[],
): Promise<LoadedBatch> => {
  const groupIds = [...new Set(mutations.map((m) => m.groupId))].sort();
  await query(LOCK, [groupIds]);
  const [loaded] = await query<Loaded>(LOAD, [
    groupIds,
    itemIds,
    mutations.flatMap((m) => ('expenseId' in m ? [m.expenseId] : [])),
    mutations.flatMap((m) => ('settlementId' in m ? [m.settlementId] : [])),
    mutations.flatMap(receiptIdOf),
  ]);
  if (!loaded) throw new Error('sync: the load statement returned no row');
  const records = loaded.groups.map(groupRecord);
  return {
    records: new Map(records.map((g) => [g.id, g])),
    processed: new Map(loaded.processed.map((p) => [p.mutation_id, p])),
    groups: new Map(
      records.map((g) => [
        g.id,
        {
          base: g.baseCurrency as Currency,
          ownerId: g.ownerId,
          version: g.version,
          changed: false,
          members: new Map(g.members.map((m) => [m.userId, { removed: !m.active }])),
        },
      ]),
    ),
    expenses: new Map(
      loaded.expenses.map(expenseRow).map((row) => [
        row.id,
        {
          id: row.id,
          groupId: row.group_id,
          data: dataOf(row),
          stamps: row.field_stamps,
          fx: fxOf(row),
          createdBy: row.created_by,
          createdAt: row.created_at,
          deletedAt: row.deleted_at,
          version: toNumber(row.version),
          dirty: false,
        },
      ]),
    ),
    settlements: new Map(
      loaded.settlements.map(settlementRow).map((row) => [
        row.id,
        {
          id: row.id,
          groupId: row.group_id,
          from: row.from_user,
          to: row.to_user,
          amountMinor: toNumber(row.amount_minor),
          createdBy: row.created_by,
          createdAt: row.created_at,
          deletedAt: row.deleted_at,
          version: toNumber(row.version),
          dirty: false,
        },
      ]),
    ),
    receipts: new Map(loaded.receipts.map((r) => [r.id, r.group_id])),
  };
};

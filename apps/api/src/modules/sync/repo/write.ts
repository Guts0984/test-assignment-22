// Writes a processed batch, and its idempotency records, in one statement whatever its size:
// every table gets one data-modifying CTE. All of them see the same snapshot and touch
// different rows, and the deferred balance triggers check the result at commit.
import type { Query } from '@kitty/db/client';
import type { LedgerChange } from '@kitty/db/ledger';
import { expenseEffect, settlementEffect } from '@kitty/shared/money/effect';
import type { Batch, ExpenseState, Outcome } from '../domain/state';

const WRITE = {
  name: 'sync_write',
  text: `WITH
  new_members AS (
    INSERT INTO group_members (group_id, user_id, role)
    SELECT "groupId", "userId", 'owner'
      FROM jsonb_to_recordset($1::jsonb) AS r("groupId" uuid, "userId" uuid)
    ON CONFLICT DO NOTHING),
  expense_rows AS (
    INSERT INTO expenses (id, group_id, title, category, expense_date, amount_minor, currency,
      payers, split, receipt_id, note, rate_status, rate_e9, rate_date, base_amount_minor,
      field_stamps, created_by, created_at, updated_at, deleted_at, version)
    SELECT * FROM jsonb_to_recordset($2::jsonb) AS r(id uuid, group_id uuid,
      title text, category text, expense_date text, amount_minor bigint, currency text,
      payers jsonb, split jsonb, receipt_id uuid, note text, rate_status text, rate_e9 bigint,
      rate_date text, base_amount_minor bigint, field_stamps jsonb, created_by uuid,
      created_at timestamptz, updated_at timestamptz, deleted_at timestamptz, version bigint)
    ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, category = EXCLUDED.category,
      expense_date = EXCLUDED.expense_date, amount_minor = EXCLUDED.amount_minor,
      currency = EXCLUDED.currency, payers = EXCLUDED.payers, split = EXCLUDED.split,
      receipt_id = EXCLUDED.receipt_id, note = EXCLUDED.note, rate_status = EXCLUDED.rate_status,
      rate_e9 = EXCLUDED.rate_e9, rate_date = EXCLUDED.rate_date,
      base_amount_minor = EXCLUDED.base_amount_minor, field_stamps = EXCLUDED.field_stamps,
      updated_at = EXCLUDED.updated_at, deleted_at = EXCLUDED.deleted_at,
      version = EXCLUDED.version),
  settlement_rows AS (
    INSERT INTO settlements (id, group_id, from_user, to_user, amount_minor, created_by,
      created_at, deleted_at, version)
    SELECT * FROM jsonb_to_recordset($3::jsonb) AS r(id uuid,
      group_id uuid, from_user uuid, to_user uuid, amount_minor bigint, created_by uuid,
      created_at timestamptz, deleted_at timestamptz, version bigint)
    ON CONFLICT (id) DO UPDATE SET deleted_at = EXCLUDED.deleted_at, version = EXCLUDED.version),
  -- Balances move by (new - old) of the touched sources only: the group is never recomputed.
  ledger_new AS (
    SELECT * FROM jsonb_to_recordset($5::jsonb)
      AS r(source_id uuid, user_id uuid, group_id uuid, net_minor bigint)),
  ledger_old AS (
    SELECT source_id, user_id, group_id, net_minor FROM ledger_entries
     WHERE source_id = ANY($4::uuid[])),
  deltas AS (
    SELECT group_id, user_id, sum(delta)::bigint AS delta
      FROM (SELECT group_id, user_id, -net_minor AS delta FROM ledger_old
            UNION ALL SELECT group_id, user_id, net_minor FROM ledger_new) AS parts
     GROUP BY group_id, user_id HAVING sum(delta) <> 0),
  balances AS (
    INSERT INTO member_balances (group_id, user_id, net_minor)
    SELECT group_id, user_id, delta FROM deltas ORDER BY group_id, user_id
    ON CONFLICT (group_id, user_id)
      DO UPDATE SET net_minor = member_balances.net_minor + EXCLUDED.net_minor),
  -- Entries that are gone are deleted; the rest are written over, so no key is touched twice.
  ledger_gone AS (
    DELETE FROM ledger_entries l USING ledger_old o
     WHERE l.source_id = o.source_id AND l.user_id = o.user_id
       AND NOT EXISTS (SELECT 1 FROM ledger_new n
                        WHERE n.source_id = o.source_id AND n.user_id = o.user_id)),
  ledger_put AS (
    INSERT INTO ledger_entries (source_id, user_id, group_id, net_minor)
    SELECT source_id, user_id, group_id, net_minor FROM ledger_new
    ON CONFLICT (source_id, user_id)
      DO UPDATE SET group_id = EXCLUDED.group_id, net_minor = EXCLUDED.net_minor),
  history_rows AS (
    INSERT INTO history (group_id, entity_id, entity_type, action, actor_id, at, version, changes)
    SELECT "groupId", "entityId", "entityType", action, "actorId", $7, version, changes
      FROM jsonb_to_recordset($6::jsonb) AS r("groupId" uuid, "entityId" uuid,
        "entityType" text, action text, "actorId" uuid, version bigint, changes jsonb)),
  -- The push outbox: written with the change, so a crash can't lose or invent a push.
  notifications AS (
    INSERT INTO notification_events (group_id, expense_id, actor_id, recipient_id, created_at)
    SELECT "groupId", "expenseId", $9::uuid, "recipientId", $7
      FROM jsonb_to_recordset($8::jsonb)
        AS r("groupId" uuid, "expenseId" uuid, "recipientId" uuid)
    ON CONFLICT (expense_id, recipient_id) DO NOTHING),
  group_versions AS (
    UPDATE groups g SET version = r.version
      FROM jsonb_to_recordset($10::jsonb) AS r(id uuid, version bigint)
     WHERE g.id = r.id)
  INSERT INTO processed_mutations (mutation_id, user_id, payload_hash, result, created_at)
  SELECT mutation_id, $9::uuid, payload_hash, result, $7
    FROM jsonb_to_recordset($11::jsonb) AS r(mutation_id uuid, payload_hash text, result jsonb)`,
};

const expenseRow = (e: ExpenseState, now: Date) => ({
  id: e.id,
  group_id: e.groupId,
  title: e.data.title,
  category: e.data.category,
  expense_date: e.data.date,
  amount_minor: String(e.data.money.amountMinor),
  currency: e.data.money.currency,
  payers: e.data.payers,
  split: e.data.split,
  receipt_id: e.data.receiptId,
  note: e.data.note,
  rate_status: e.fx.status,
  rate_e9: e.fx.rateE9,
  rate_date: e.fx.rateDate,
  base_amount_minor: e.fx.baseAmountMinor === null ? null : String(e.fx.baseAmountMinor),
  field_stamps: e.stamps,
  created_by: e.createdBy,
  created_at: e.createdAt.toISOString(),
  updated_at: now.toISOString(),
  deleted_at: e.deletedAt?.toISOString() ?? null,
  version: e.version,
});

export type Fresh = { mutation_id: string; payload_hash: string; result: Outcome };

export const writeBatch = async (
  query: Query,
  batch: Batch,
  fresh: readonly Fresh[],
): Promise<void> => {
  const expenses = [...batch.expenses.values()].filter((e) => e.dirty);
  const settlements = [...batch.settlements.values()].filter((s) => s.dirty);
  const groups = [...batch.groups].filter(([, g]) => g.changed);
  if (fresh.length === 0 && expenses.length + settlements.length + groups.length === 0) return;

  const ledger: LedgerChange[] = [
    ...expenses.map((e) => ({
      sourceId: e.id,
      groupId: e.groupId,
      // Deleted and rate-pending expenses have no effect on balances.
      effect:
        e.deletedAt || e.fx.baseAmountMinor === null
          ? undefined
          : expenseEffect(e.data, e.fx.baseAmountMinor),
    })),
    ...settlements.map((s) => ({
      sourceId: s.id,
      groupId: s.groupId,
      effect: s.deletedAt ? undefined : settlementEffect(s.from, s.to, s.amountMinor),
    })),
  ];
  const entries = ledger.flatMap((c) =>
    [...(c.effect ?? [])].map(([userId, net]) => ({
      source_id: c.sourceId,
      user_id: userId,
      group_id: c.groupId,
      net_minor: String(net),
    })),
  );

  await query(WRITE, [
    JSON.stringify(batch.newMembers),
    JSON.stringify(expenses.map((e) => expenseRow(e, batch.now))),
    JSON.stringify(
      settlements.map((s) => ({
        id: s.id,
        group_id: s.groupId,
        from_user: s.from,
        to_user: s.to,
        amount_minor: String(s.amountMinor),
        created_by: s.createdBy,
        created_at: s.createdAt.toISOString(),
        deleted_at: s.deletedAt?.toISOString() ?? null,
        version: s.version,
      })),
    ),
    ledger.map((c) => c.sourceId),
    JSON.stringify(entries),
    JSON.stringify(batch.history),
    batch.now,
    JSON.stringify(batch.notifications),
    batch.userId,
    JSON.stringify(groups.map(([id, g]) => ({ id, version: g.version }))),
    JSON.stringify(fresh),
  ]);
};

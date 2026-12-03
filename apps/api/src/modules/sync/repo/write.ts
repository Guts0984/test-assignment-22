// Writes a processed batch with one statement per table, whatever its size.
import type { Tx } from '@kitty/db/client';
import { writeLedger, type LedgerChange } from '@kitty/db/ledger';
import { expenseEffect, settlementEffect } from '@kitty/shared/money/effect';
import type { Batch, ExpenseState } from '../domain/state';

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

const upsertExpenses = async (tx: Tx, rows: unknown[]): Promise<void> => {
  if (rows.length === 0) return;
  await tx.$executeRaw`
    INSERT INTO expenses (id, group_id, title, category, expense_date, amount_minor, currency,
      payers, split, receipt_id, note, rate_status, rate_e9, rate_date, base_amount_minor,
      field_stamps, created_by, created_at, updated_at, deleted_at, version)
    SELECT * FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS r(id uuid, group_id uuid,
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
      version = EXCLUDED.version`;
};

export const writeBatch = async (tx: Tx, batch: Batch): Promise<void> => {
  const expenses = [...batch.expenses.values()].filter((e) => e.dirty);
  const settlements = [...batch.settlements.values()].filter((s) => s.dirty);
  const groups = [...batch.groups].filter(([, g]) => g.changed);

  if (batch.newMembers.length > 0) {
    await tx.$executeRaw`
      INSERT INTO group_members (group_id, user_id, role)
      SELECT "groupId", "userId", 'owner'
        FROM jsonb_to_recordset(${JSON.stringify(batch.newMembers)}::jsonb)
          AS r("groupId" uuid, "userId" uuid)
      ON CONFLICT DO NOTHING`;
  }
  await upsertExpenses(
    tx,
    expenses.map((e) => expenseRow(e, batch.now)),
  );
  if (settlements.length > 0) {
    const rows = settlements.map((s) => ({
      id: s.id,
      group_id: s.groupId,
      from_user: s.from,
      to_user: s.to,
      amount_minor: String(s.amountMinor),
      created_by: s.createdBy,
      created_at: s.createdAt.toISOString(),
      deleted_at: s.deletedAt?.toISOString() ?? null,
      version: s.version,
    }));
    await tx.$executeRaw`
      INSERT INTO settlements (id, group_id, from_user, to_user, amount_minor, created_by,
        created_at, deleted_at, version)
      SELECT * FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS r(id uuid,
        group_id uuid, from_user uuid, to_user uuid, amount_minor bigint, created_by uuid,
        created_at timestamptz, deleted_at timestamptz, version bigint)
      ON CONFLICT (id) DO UPDATE SET deleted_at = EXCLUDED.deleted_at, version = EXCLUDED.version`;
  }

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
  await writeLedger(tx, ledger);

  if (batch.history.length > 0) {
    await tx.$executeRaw`
      INSERT INTO history (group_id, entity_id, entity_type, action, actor_id, at, version, changes)
      SELECT "groupId", "entityId", "entityType", action, "actorId", ${batch.now}, version, changes
        FROM jsonb_to_recordset(${JSON.stringify(batch.history)}::jsonb) AS r("groupId" uuid,
          "entityId" uuid, "entityType" text, action text, "actorId" uuid, version bigint,
          changes jsonb)`;
  }
  if (batch.notifications.length > 0) {
    // The push outbox: written with the change, so a crash can't lose or invent a push.
    await tx.$executeRaw`
      INSERT INTO notification_events (group_id, expense_id, actor_id, recipient_id, created_at)
      SELECT "groupId", "expenseId", ${batch.userId}::uuid, "recipientId", ${batch.now}
        FROM jsonb_to_recordset(${JSON.stringify(batch.notifications)}::jsonb)
          AS r("groupId" uuid, "expenseId" uuid, "recipientId" uuid)
      ON CONFLICT (expense_id, recipient_id) DO NOTHING`;
  }
  if (groups.length > 0) {
    const rows = groups.map(([id, g]) => ({ id, version: g.version }));
    await tx.$executeRaw`
      UPDATE groups g SET version = r.version
        FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS r(id uuid, version bigint)
       WHERE g.id = r.id`;
  }
};

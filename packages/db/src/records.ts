// Database rows to wire records, shared by the api and the worker.
import type { Currency } from '@kitty/shared/money/currency';
import type { ExpenseData } from '@kitty/shared/schemas/expense';
import type { FieldStamps } from '@kitty/shared/sync/merge';
import type { ExpenseRecord, SettlementRecord } from '@kitty/shared/sync/protocol';
import { toNumber } from './client';

export type ExpenseRow = {
  id: string;
  group_id: string;
  title: string;
  category: string;
  expense_date: string;
  amount_minor: bigint;
  currency: string;
  payers: ExpenseData['payers'];
  split: ExpenseData['split'];
  receipt_id: string | null;
  note: string;
  rate_status: 'not_needed' | 'pending' | 'fixed';
  rate_e9: bigint | null;
  rate_date: string | null;
  base_amount_minor: bigint | null;
  field_stamps: FieldStamps;
  created_by: string;
  created_at: Date;
  updated_at: Date;
  deleted_at: Date | null;
  version: bigint;
};

export const dataOf = (row: ExpenseRow): ExpenseData => ({
  title: row.title,
  category: row.category as ExpenseData['category'],
  date: row.expense_date,
  money: { amountMinor: toNumber(row.amount_minor), currency: row.currency.trim() as Currency },
  payers: row.payers,
  split: row.split,
  receiptId: row.receipt_id,
  note: row.note,
});

export const fxOf = (row: ExpenseRow): ExpenseRecord['fx'] => ({
  status: row.rate_status,
  rateE9: row.rate_e9 === null ? null : String(row.rate_e9),
  rateDate: row.rate_date,
  baseAmountMinor: row.base_amount_minor === null ? null : toNumber(row.base_amount_minor),
});

export const expenseRecord = (row: ExpenseRow): ExpenseRecord => ({
  id: row.id,
  groupId: row.group_id,
  data: dataOf(row),
  createdBy: row.created_by,
  createdAt: row.created_at.toISOString(),
  version: toNumber(row.version),
  fieldVersions: Object.fromEntries(
    Object.entries(row.field_stamps).map(([field, stamp]) => [field, stamp?.v ?? 0]),
  ),
  fx: fxOf(row),
  deletedAt: row.deleted_at?.toISOString() ?? null,
});

export type SettlementRow = {
  id: string;
  group_id: string;
  from_user: string;
  to_user: string;
  amount_minor: bigint;
  created_by: string;
  created_at: Date;
  deleted_at: Date | null;
  version: bigint;
};

export const settlementRecord = (row: SettlementRow): SettlementRecord => ({
  id: row.id,
  groupId: row.group_id,
  from: row.from_user,
  to: row.to_user,
  amountMinor: toNumber(row.amount_minor),
  createdBy: row.created_by,
  createdAt: row.created_at.toISOString(),
  version: toNumber(row.version),
  deletedAt: row.deleted_at?.toISOString() ?? null,
});

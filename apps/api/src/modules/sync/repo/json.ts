// Rows that Postgres sends as JSON in one round trip. Big integers travel as text, so no
// value passes through a lossy JSON number; timestamps travel as ISO strings.
import { toNumber } from '@kitty/db/client';
import type { ExpenseRow, SettlementRow } from '@kitty/db/records';
import type { Currency } from '@kitty/shared/money/currency';
import type { GroupRecord } from '@kitty/shared/sync/protocol';

/** SQL for one expense row `x` as a JSON object. */
export const EXPENSE_JSON = `json_build_object('id', x.id, 'group_id', x.group_id,
  'title', x.title, 'category', x.category, 'expense_date', x.expense_date,
  'amount_minor', x.amount_minor::text, 'currency', x.currency, 'payers', x.payers,
  'split', x.split, 'receipt_id', x.receipt_id, 'note', x.note, 'rate_status', x.rate_status,
  'rate_e9', x.rate_e9::text, 'rate_date', x.rate_date,
  'base_amount_minor', x.base_amount_minor::text, 'field_stamps', x.field_stamps,
  'created_by', x.created_by, 'created_at', x.created_at, 'updated_at', x.updated_at,
  'deleted_at', x.deleted_at, 'version', x.version::text)`;

/** SQL for one settlement row `x` as a JSON object. */
export const SETTLEMENT_JSON = `json_build_object('id', x.id, 'group_id', x.group_id,
  'from_user', x.from_user, 'to_user', x.to_user, 'amount_minor', x.amount_minor::text,
  'created_by', x.created_by, 'created_at', x.created_at, 'deleted_at', x.deleted_at,
  'version', x.version::text)`;

/** SQL for the groups in `$1` with their members, as GroupRecord-shaped JSON. */
export const groupsJson = (ids: string): string => `(SELECT COALESCE(json_agg(json_build_object(
    'id', g.id, 'name', g.name, 'baseCurrency', g.base_currency, 'ownerId', g.owner_id,
    'version', g.version::text,
    'members', (SELECT COALESCE(json_agg(json_build_object('userId', m.user_id,
        'displayName', u.display_name, 'role', m.role, 'active', m.removed_at IS NULL)
        ORDER BY m.user_id), '[]')
      FROM group_members m JOIN users u ON u.id = m.user_id WHERE m.group_id = g.id))), '[]')
  FROM groups g WHERE g.id = ANY(${ids}))`;

type Wire<T> = {
  [K in keyof T]: T[K] extends bigint
    ? string
    : T[K] extends bigint | null
      ? string | null
      : T[K] extends Date
        ? string
        : T[K] extends Date | null
          ? string | null
          : T[K];
};
export type ExpenseJson = Wire<ExpenseRow>;
export type SettlementJson = Wire<SettlementRow>;
export type GroupJson = Omit<GroupRecord, 'version' | 'members'> & {
  version: string;
  members: (Omit<GroupRecord['members'][number], 'role'> & { role: string })[];
};

const big = (value: string): bigint => BigInt(value);
const bigOrNull = (value: string | null): bigint | null => (value === null ? null : BigInt(value));
const dateOrNull = (value: string | null): Date | null => (value === null ? null : new Date(value));

export const expenseRow = (j: ExpenseJson): ExpenseRow => ({
  ...j,
  amount_minor: big(j.amount_minor),
  rate_e9: bigOrNull(j.rate_e9),
  base_amount_minor: bigOrNull(j.base_amount_minor),
  created_at: new Date(j.created_at),
  updated_at: new Date(j.updated_at),
  deleted_at: dateOrNull(j.deleted_at),
  version: big(j.version),
});

export const settlementRow = (j: SettlementJson): SettlementRow => ({
  ...j,
  amount_minor: big(j.amount_minor),
  created_at: new Date(j.created_at),
  deleted_at: dateOrNull(j.deleted_at),
  version: big(j.version),
});

export const groupRecord = (j: GroupJson): GroupRecord => ({
  ...j,
  baseCurrency: j.baseCurrency.trim() as Currency,
  version: toNumber(big(j.version)),
  members: j.members.map((m) => ({ ...m, role: m.role === 'owner' ? 'owner' : 'member' })),
});

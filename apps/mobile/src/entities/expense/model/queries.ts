// Everything a screen shows about expenses, read from SQLite only.
import type { Currency } from '@kitty/shared/money/currency';
import type { ExpenseData, ExpenseField } from '@kitty/shared/schemas/expense';
import type { Fx, HistoryRecord } from '@kitty/shared/sync/protocol';
import { int, nullable, text, type Row, type Sql } from '@kitty/shared/sync/local/port';

export type ExpenseRow = {
  readonly id: string;
  readonly title: string;
  readonly category: string;
  readonly date: string;
  readonly amountMinor: number;
  readonly currency: Currency;
  readonly ratePending: boolean;
  readonly pending: boolean;
  readonly conflicted: boolean;
};

export type ExpenseDetail = {
  readonly id: string;
  readonly groupId: string;
  readonly data: ExpenseData;
  readonly fx: Fx;
  readonly createdBy: string;
  readonly deleted: boolean;
  readonly pending: boolean;
  readonly uploading: boolean;
};

export type Conflict = {
  readonly field: ExpenseField;
  readonly mine: unknown;
  readonly theirs: unknown;
};

const listRow = (r: Row): ExpenseRow => ({
  id: text(r, 'id'),
  title: text(r, 'title'),
  category: text(r, 'category'),
  date: text(r, 'date'),
  amountMinor: int(r, 'amount_minor'),
  currency: text(r, 'currency') as Currency,
  ratePending: int(r, 'rate_pending') === 1,
  pending: int(r, 'pending') === 1,
  conflicted: int(r, 'conflicted') === 1,
});

export const listExpenses = async (db: Sql, groupId: string): Promise<ExpenseRow[]> => {
  const rows = await db.query(
    `SELECT e.id, e.title, e.category, e.date, e.amount_minor, e.currency, e.pending,
            json_extract(e.fx_json, '$.status') = 'pending' AS rate_pending,
            EXISTS (SELECT 1 FROM conflicts c WHERE c.entity_id = e.id) AS conflicted
       FROM expenses e WHERE e.group_id = ? AND e.deleted = 0
      ORDER BY e.date DESC, e.created_at DESC, e.id`,
    [groupId],
  );
  return rows.map(listRow);
};

export const getExpense = async (db: Sql, id: string): Promise<ExpenseDetail | null> => {
  const [r] = await db.query(
    `SELECT *, EXISTS (SELECT 1 FROM uploads u WHERE u.expense_id = expenses.id) AS uploading
       FROM expenses WHERE id = ?`,
    [id],
  );
  const json = nullable(r, 'data_json');
  if (!r || !json) return null;
  return {
    id,
    groupId: text(r, 'group_id'),
    data: JSON.parse(json) as ExpenseData,
    fx: JSON.parse(text(r, 'fx_json')) as Fx,
    createdBy: text(r, 'created_by'),
    deleted: int(r, 'deleted') === 1,
    pending: int(r, 'pending') === 1,
    uploading: int(r, 'uploading') === 1,
  };
};

export const listConflicts = async (db: Sql, expenseId: string): Promise<Conflict[]> => {
  const rows = await db.query(
    'SELECT field, mine_json, theirs_json FROM conflicts WHERE entity_id = ? ORDER BY field',
    [expenseId],
  );
  return rows.map((r) => ({
    field: text(r, 'field') as ExpenseField,
    mine: JSON.parse(text(r, 'mine_json')) as unknown,
    theirs: JSON.parse(text(r, 'theirs_json')) as unknown,
  }));
};

export const listHistory = async (db: Sql, groupId: string): Promise<HistoryRecord[]> => {
  const rows = await db.query(
    'SELECT json FROM history WHERE group_id = ? ORDER BY at DESC, id DESC LIMIT 200',
    [groupId],
  );
  return rows.map((r) => JSON.parse(text(r, 'json')) as HistoryRecord);
};

export type Notice = { readonly id: number; readonly code: string; readonly label: string };

export const listNotices = async (db: Sql, groupId: string): Promise<Notice[]> => {
  const rows = await db.query(
    'SELECT id, code, label FROM notices WHERE group_id = ? ORDER BY id',
    [groupId],
  );
  return rows.map((r) => ({ id: int(r, 'id'), code: text(r, 'code'), label: text(r, 'label') }));
};

export const dismissNotice = (db: Sql, id: number): Promise<void> =>
  db.run('DELETE FROM notices WHERE id = ?', [id]);

export const noticeText = (notice: Notice): string => {
  const what = notice.label ? `"${notice.label}"` : 'an expense';
  if (notice.code === 'EXPENSE_DELETED') {
    return `Your edit of ${what} was not applied: the expense was deleted.`;
  }
  if (notice.code === 'GROUP_ACCESS_REVOKED') {
    return 'You no longer have access to a group. Its data was removed from this phone.';
  }
  return `A change to ${what} was refused by the server (${notice.code}).`;
};

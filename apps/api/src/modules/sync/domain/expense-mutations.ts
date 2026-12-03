import { canonical } from '@kitty/shared/canonical';
import { EXPENSE_FIELDS, expenseMemberIds, type ExpenseData } from '@kitty/shared/schemas/expense';
import { nextFx } from '@kitty/shared/sync/fx-state';
import { initialStamps, mergeExpense } from '@kitty/shared/sync/merge';
import type { Mutation } from '@kitty/shared/sync/protocol';
import {
  applied,
  isActive,
  rejected,
  touch,
  type Batch,
  type ExpenseState,
  type GroupState,
  type Outcome,
} from './state';

type Of<T extends Mutation['type']> = Extract<Mutation, { type: T }>;

/** People added to an expense must be current members; those already on it may stay. */
const membersAllowed = (
  group: GroupState,
  data: Partial<ExpenseData>,
  current?: ExpenseData,
): boolean => {
  const already = new Set(current ? expenseMemberIds(current) : []);
  return expenseMemberIds(data).every((id) => already.has(id) || isActive(group, id));
};

const receiptAllowed = (batch: Batch, groupId: string, receiptId?: string | null): boolean =>
  !receiptId || batch.receipts.get(receiptId) === groupId;

const record = (
  batch: Batch,
  expense: ExpenseState,
  action: 'created' | 'updated' | 'deleted',
  changes: { field: string; old: unknown; new: unknown }[],
): void => {
  batch.history.push({
    groupId: expense.groupId,
    entityId: expense.id,
    entityType: 'expense',
    action,
    actorId: batch.userId,
    version: expense.version,
    changes,
  });
};

export const createExpense = (
  batch: Batch,
  group: GroupState,
  mutation: Of<'expense.create'>,
): Outcome => {
  const { expenseId, groupId, data } = mutation;
  const existing = batch.expenses.get(expenseId);
  if (existing) {
    const same = existing.groupId === groupId && canonical(existing.data) === canonical(data);
    return same ? applied : rejected('ID_CONFLICT');
  }
  if (!membersAllowed(group, data)) return rejected('NOT_A_MEMBER');
  if (!receiptAllowed(batch, groupId, data.receiptId)) return rejected('RECEIPT_NOT_FOUND');
  const version = touch(group);
  const expense: ExpenseState = {
    id: expenseId,
    groupId,
    data,
    stamps: initialStamps(version, batch.deviceId),
    fx: nextFx(group.base, data),
    createdBy: batch.userId,
    createdAt: batch.now,
    deletedAt: null,
    version,
    dirty: true,
  };
  batch.expenses.set(expenseId, expense);
  record(
    batch,
    expense,
    'created',
    EXPENSE_FIELDS.map((field) => ({ field, old: null, new: data[field] })),
  );
  for (const recipientId of expenseMemberIds(data)) {
    if (recipientId !== batch.userId && isActive(group, recipientId)) {
      batch.notifications.push({ groupId, expenseId, recipientId });
    }
  }
  return applied;
};

const find = (batch: Batch, groupId: string, id: string): ExpenseState | undefined => {
  const expense = batch.expenses.get(id);
  // An id from another group is indistinguishable from a missing one.
  return expense?.groupId === groupId ? expense : undefined;
};

export const updateExpense = (
  batch: Batch,
  group: GroupState,
  mutation: Of<'expense.update'>,
): Outcome => {
  const expense = find(batch, mutation.groupId, mutation.expenseId);
  if (!expense) return rejected('EXPENSE_NOT_FOUND');
  if (expense.deletedAt) return rejected('EXPENSE_DELETED');
  // A version the server never issued is forged.
  if (Object.values(mutation.base).some((v) => v !== undefined && v > group.version)) {
    return rejected('VERSION_INVALID');
  }
  const changes = Object.fromEntries(
    Object.entries(mutation.changes).filter(([, value]) => value !== undefined),
  ) as Partial<ExpenseData>;
  if (!membersAllowed(group, changes, expense.data)) return rejected('NOT_A_MEMBER');
  if (!receiptAllowed(batch, expense.groupId, changes.receiptId)) {
    return rejected('RECEIPT_NOT_FOUND');
  }
  const nextVersion = group.changed ? group.version : group.version + 1;
  const merged = mergeExpense({
    current: expense.data,
    stamps: expense.stamps,
    changes,
    base: mutation.base,
    deviceId: batch.deviceId,
    nextVersion,
  });
  if (merged.applied.length > 0) {
    const before = expense.data;
    expense.version = touch(group);
    expense.fx = nextFx(group.base, merged.data, { data: before, fx: expense.fx });
    expense.data = merged.data;
    expense.stamps = merged.stamps;
    expense.dirty = true;
    record(
      batch,
      expense,
      'updated',
      merged.applied.map((field) => ({ field, old: before[field], new: merged.data[field] })),
    );
  }
  return merged.conflicts.length > 0
    ? { status: 'conflict', conflicts: [...merged.conflicts] }
    : applied;
};

/** Delete wins: no version check, and repeating it changes nothing. */
export const deleteExpense = (
  batch: Batch,
  group: GroupState,
  mutation: Of<'expense.delete'>,
): Outcome => {
  const expense = find(batch, mutation.groupId, mutation.expenseId);
  if (!expense) return rejected('EXPENSE_NOT_FOUND');
  if (expense.deletedAt) return applied;
  expense.version = touch(group);
  expense.deletedAt = batch.now;
  expense.dirty = true;
  record(batch, expense, 'deleted', [{ field: 'title', old: expense.data.title, new: null }]);
  return applied;
};

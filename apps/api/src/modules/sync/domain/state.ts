// In-memory picture of everything one batch touches. Handlers edit this draft; the repo
// then writes all of it with a fixed number of statements.
import type { Currency } from '@kitty/shared/money/currency';
import type { ErrorCode } from '@kitty/shared/errors/codes';
import type { ExpenseData } from '@kitty/shared/schemas/expense';
import type { FieldStamps } from '@kitty/shared/sync/merge';
import type { FieldConflict, Fx, HistoryRecord } from '@kitty/shared/sync/protocol';

export type GroupState = {
  base: Currency;
  ownerId: string;
  version: number;
  changed: boolean;
  /** userId -> removed? */
  members: Map<string, { removed: boolean }>;
};

export type ExpenseState = {
  id: string;
  groupId: string;
  data: ExpenseData;
  stamps: FieldStamps;
  fx: Fx;
  createdBy: string;
  createdAt: Date;
  deletedAt: Date | null;
  version: number;
  dirty: boolean;
};

export type SettlementState = {
  id: string;
  groupId: string;
  from: string;
  to: string;
  amountMinor: number;
  createdBy: string;
  createdAt: Date;
  deletedAt: Date | null;
  version: number;
  dirty: boolean;
};

export type HistoryDraft = Omit<HistoryRecord, 'id' | 'at'>;

export type Batch = {
  readonly userId: string;
  readonly deviceId: string;
  readonly now: Date;
  readonly groups: Map<string, GroupState>;
  readonly expenses: Map<string, ExpenseState>;
  readonly settlements: Map<string, SettlementState>;
  /** receiptId -> group it belongs to */
  readonly receipts: Map<string, string>;
  /** Groups inserted by this very transaction. */
  readonly createdGroups: Set<string>;
  readonly history: HistoryDraft[];
  readonly newMembers: { groupId: string; userId: string }[];
  readonly notifications: { groupId: string; expenseId: string; recipientId: string }[];
};

export type Outcome = {
  status: 'applied' | 'conflict' | 'rejected';
  code?: ErrorCode;
  conflicts?: FieldConflict[];
};

export const applied: Outcome = { status: 'applied' };
export const rejected = (code: ErrorCode): Outcome => ({ status: 'rejected', code });

/** One new version per group per transaction, assigned on the first change. */
export const touch = (group: GroupState): number => {
  if (!group.changed) {
    group.version += 1;
    group.changed = true;
  }
  return group.version;
};

export const isActive = (group: GroupState, userId: string): boolean =>
  group.members.get(userId)?.removed === false;

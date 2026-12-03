import type { Mutation } from '@kitty/shared/sync/protocol';
import { createExpense, deleteExpense, updateExpense } from './expense-mutations';
import {
  applied,
  isActive,
  rejected,
  touch,
  type Batch,
  type GroupState,
  type Outcome,
  type SettlementState,
} from './state';

type Of<T extends Mutation['type']> = Extract<Mutation, { type: T }>;

const createGroup = (batch: Batch, group: GroupState, mutation: Of<'group.create'>): Outcome => {
  if (!batch.createdGroups.has(mutation.groupId)) {
    return group.ownerId === batch.userId ? applied : rejected('ID_CONFLICT');
  }
  const version = touch(group);
  group.members.set(batch.userId, { removed: false });
  batch.newMembers.push({ groupId: mutation.groupId, userId: batch.userId });
  batch.history.push({
    groupId: mutation.groupId,
    entityId: batch.userId,
    entityType: 'member',
    action: 'created',
    actorId: batch.userId,
    version,
    changes: [],
  });
  return applied;
};

const recordSettlement = (
  batch: Batch,
  settlement: SettlementState,
  action: 'created' | 'deleted',
): void => {
  batch.history.push({
    groupId: settlement.groupId,
    entityId: settlement.id,
    entityType: 'settlement',
    action,
    actorId: batch.userId,
    version: settlement.version,
    changes: [
      {
        field: 'amount',
        old: action === 'deleted' ? settlement.amountMinor : null,
        new: action === 'created' ? settlement.amountMinor : null,
      },
    ],
  });
};

const createSettlement = (
  batch: Batch,
  group: GroupState,
  mutation: Of<'settlement.create'>,
): Outcome => {
  const { settlementId, groupId, from, to, amountMinor } = mutation;
  const existing = batch.settlements.get(settlementId);
  if (existing) {
    // The same transfer recorded from a second phone or a second tap: one payment.
    const same =
      existing.groupId === groupId &&
      existing.from === from &&
      existing.to === to &&
      existing.amountMinor === amountMinor;
    return same ? applied : rejected('ID_CONFLICT');
  }
  // Former members can still be paid back, so any member record counts.
  if (from === to || !group.members.has(from) || !group.members.has(to)) {
    return rejected('NOT_A_MEMBER');
  }
  const settlement: SettlementState = {
    id: settlementId,
    groupId,
    from,
    to,
    amountMinor,
    createdBy: batch.userId,
    createdAt: batch.now,
    deletedAt: null,
    version: touch(group),
    dirty: true,
  };
  batch.settlements.set(settlementId, settlement);
  recordSettlement(batch, settlement, 'created');
  return applied;
};

const deleteSettlement = (
  batch: Batch,
  group: GroupState,
  mutation: Of<'settlement.delete'>,
): Outcome => {
  const settlement = batch.settlements.get(mutation.settlementId);
  if (settlement?.groupId !== mutation.groupId) return rejected('SETTLEMENT_NOT_FOUND');
  if (settlement.deletedAt) return applied;
  settlement.version = touch(group);
  settlement.deletedAt = batch.now;
  settlement.dirty = true;
  recordSettlement(batch, settlement, 'deleted');
  return applied;
};

/** Authorizes against the group, then dispatches. Pure apart from the batch draft. */
export const processMutation = (batch: Batch, mutation: Mutation): Outcome => {
  const group = batch.groups.get(mutation.groupId);
  if (!group) return rejected('NOT_FOUND');
  if (mutation.type === 'group.create') return createGroup(batch, group, mutation);
  if (!isActive(group, batch.userId)) {
    return rejected(group.members.has(batch.userId) ? 'GROUP_ACCESS_REVOKED' : 'NOT_FOUND');
  }
  switch (mutation.type) {
    case 'expense.create':
      return createExpense(batch, group, mutation);
    case 'expense.update':
      return updateExpense(batch, group, mutation);
    case 'expense.delete':
      return deleteExpense(batch, group, mutation);
    case 'settlement.create':
      return createSettlement(batch, group, mutation);
    case 'settlement.delete':
      return deleteSettlement(batch, group, mutation);
  }
};

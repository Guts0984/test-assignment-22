import { addExpense, editExpense } from '@kitty/shared/sync/local/commands';
import type { ExpenseData } from '@kitty/shared/schemas/expense';
import type { Services } from '@/shared/model/services';

export type SaveResult = { readonly expenseId: string; readonly outcome: 'saved' | 'deleted' };

/** Writes locally and returns at once; the network is the sync engine's business. */
export const saveExpense = async (
  services: Services,
  input: { groupId: string; expenseId?: string; data: ExpenseData },
): Promise<SaveResult> => {
  const deps = { db: services.db, now: services.now, newId: services.newId };
  if (!input.expenseId) {
    const expenseId = await addExpense(deps, input.groupId, input.data);
    services.sync.requestAfterRefresh();
    return { expenseId, outcome: 'saved' };
  }
  const outcome = await editExpense(deps, input.expenseId, input.data);
  if (outcome === 'saved') services.sync.requestAfterRefresh();
  return { expenseId: input.expenseId, outcome: outcome === 'deleted' ? 'deleted' : 'saved' };
};

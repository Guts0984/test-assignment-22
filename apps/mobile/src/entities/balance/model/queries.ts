import { priorSettlements } from '@kitty/shared/sync/local/commands';
import { readBalances } from '@kitty/shared/sync/local/queries';
import { settleUp, type Transfer } from '@kitty/shared/money/settle-up';
import type { Sql } from '@kitty/shared/sync/local/port';

/** `priorCount` is captured with the suggestion: tapping it twice records one payment. */
export type Suggestion = Transfer & { readonly priorCount: number };

export type Balances = {
  readonly net: readonly { readonly userId: string; readonly netMinor: number }[];
  readonly transfers: readonly Suggestion[];
};

export const readGroupBalances = async (db: Sql, groupId: string): Promise<Balances> => {
  const balances = await readBalances(db, groupId);
  const transfers: Suggestion[] = [];
  for (const transfer of settleUp(balances)) {
    const priorCount = await priorSettlements(db, groupId, transfer.from, transfer.to);
    transfers.push({ ...transfer, priorCount });
  }
  return {
    net: [...balances].map(([userId, netMinor]) => ({ userId, netMinor })),
    transfers,
  };
};

export const balanceText = (netMinor: number, format: (minor: number) => string): string => {
  if (netMinor === 0) return 'settled up';
  return netMinor > 0 ? `is owed ${format(netMinor)}` : `owes ${format(-netMinor)}`;
};

export const myBalanceText = (netMinor: number, format: (minor: number) => string): string => {
  if (netMinor === 0) return 'You are settled up';
  return netMinor > 0 ? `You are owed ${format(netMinor)}` : `You owe ${format(-netMinor)}`;
};

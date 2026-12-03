// Runs the money pipeline on golden inputs. Node, Jest and Hermes must produce identical text.
import { canonical } from '../canonical';
import type { Currency } from '../money/currency';
import { fullBalances } from '../money/balances';
import { expenseEffect, shares, type ExpenseShape } from '../money/effect';
import { formatMoney } from '../money/format';
import { convert } from '../money/fx';
import { settleUp } from '../money/settle-up';
import { suggestedSettlementId } from '../sync/settlement-id';

export type GoldenGroup = {
  readonly id: string;
  readonly base: Currency;
  readonly expenses: readonly (ExpenseShape & {
    readonly amountMinor: number;
    readonly currency: Currency;
    readonly rateE9: string;
  })[];
};

export const computeGolden = (group: GoldenGroup) => {
  const computed = group.expenses.map((expense) => {
    const base =
      expense.currency === group.base
        ? expense.amountMinor
        : convert(expense.amountMinor, expense.currency, group.base, expense.rateE9);
    return {
      base,
      shares: [...shares(expense, expense.amountMinor)],
      effect: expenseEffect(expense, base),
    };
  });
  const balances = fullBalances(computed.map((c) => c.effect));
  const transfers = settleUp(balances);
  return {
    expenses: computed.map((c) => ({ base: c.base, shares: c.shares, effect: [...c.effect] })),
    balances: [...balances].sort(([a], [b]) => (a < b ? -1 : 1)),
    transfers,
    labels: transfers.map((t) => formatMoney(t.amountMinor, group.base)),
    settlementIds: transfers.map((t) =>
      suggestedSettlementId({ groupId: group.id, ...t, priorCount: 0 }),
    ),
  };
};

export const checkGolden = (
  vectors: readonly { readonly input: GoldenGroup; readonly expected: unknown }[],
): number => {
  vectors.forEach((vector, index) => {
    if (canonical(computeGolden(vector.input)) !== canonical(vector.expected)) {
      throw new Error(`golden vector ${index} differs`);
    }
  });
  return vectors.length;
};

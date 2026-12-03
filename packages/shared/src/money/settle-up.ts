import { compareIds } from '../canonical';
import type { Balances } from './balances';

export type Transfer = { readonly from: string; readonly to: string; readonly amountMinor: number };

type Open = { readonly id: string; readonly amount: number };

const byAmount = (a: Open, b: Open): number => b.amount - a.amount || compareIds(a.id, b.id);

/**
 * Deterministic "who pays whom". Exact opposite pairs are matched first, then the largest
 * debtor pays the largest creditor. At most n-1 transfers for n non-zero balances.
 * (The true minimum is NP-hard.)
 */
export const settleUp = (balances: Balances): readonly Transfer[] => {
  const entries = [...balances].filter(([, v]) => v !== 0).sort(([a], [b]) => compareIds(a, b));
  if (entries.reduce((acc, [, v]) => acc + v, 0) !== 0) {
    throw new RangeError('balances must sum to zero');
  }
  let creditors: Open[] = entries.filter(([, v]) => v > 0).map(([id, v]) => ({ id, amount: v }));
  let debtors: Open[] = entries.filter(([, v]) => v < 0).map(([id, v]) => ({ id, amount: -v }));
  const transfers: Transfer[] = [];

  for (const debtor of [...debtors]) {
    const match = creditors.find((c) => c.amount === debtor.amount);
    if (!match) continue;
    transfers.push({ from: debtor.id, to: match.id, amountMinor: debtor.amount });
    creditors = creditors.filter((c) => c.id !== match.id);
    debtors = debtors.filter((d) => d.id !== debtor.id);
  }

  while (debtors.length > 0) {
    creditors.sort(byAmount);
    debtors.sort(byAmount);
    const debtor = debtors[0];
    const creditor = creditors[0];
    if (!debtor || !creditor) break;
    const amount = Math.min(debtor.amount, creditor.amount);
    transfers.push({ from: debtor.id, to: creditor.id, amountMinor: amount });
    debtors = [{ id: debtor.id, amount: debtor.amount - amount }, ...debtors.slice(1)].filter(
      (d) => d.amount > 0,
    );
    creditors = [
      { id: creditor.id, amount: creditor.amount - amount },
      ...creditors.slice(1),
    ].filter((c) => c.amount > 0);
  }
  return transfers;
};

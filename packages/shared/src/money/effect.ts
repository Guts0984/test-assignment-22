import { split } from './split';

export type Effect = ReadonlyMap<string, number>;

export type ExpenseShape = {
  readonly payers: readonly { readonly userId: string; readonly amountMinor: number }[];
  readonly split:
    | { readonly mode: 'equal'; readonly participants: readonly { readonly userId: string }[] }
    | {
        readonly mode: 'shares';
        readonly participants: readonly { readonly userId: string; readonly weight: number }[];
      }
    | {
        readonly mode: 'exact';
        readonly participants: readonly { readonly userId: string; readonly amountMinor: number }[];
      };
};

export const splitWeights = (value: ExpenseShape['split']) => {
  switch (value.mode) {
    case 'equal':
      return value.participants.map((p) => ({ id: p.userId, weight: 1 }));
    case 'shares':
      return value.participants.map((p) => ({ id: p.userId, weight: p.weight }));
    case 'exact':
      return value.participants.map((p) => ({ id: p.userId, weight: p.amountMinor }));
  }
};

/** What each participant owes for `total` (the amount in the original or the base currency). */
export const shares = (expense: ExpenseShape, total: number): Effect =>
  split(total, splitWeights(expense.split));

/**
 * Per-member effect in the base currency: what they paid minus what they owe.
 * Positive means the group owes the member. Always sums to zero.
 */
export const expenseEffect = (expense: ExpenseShape, baseAmountMinor: number): Effect => {
  const paid = split(
    baseAmountMinor,
    expense.payers.map((p) => ({ id: p.userId, weight: p.amountMinor })),
  );
  const owed = shares(expense, baseAmountMinor);
  const net = new Map<string, number>();
  for (const [id, value] of paid) net.set(id, value);
  for (const [id, value] of owed) net.set(id, (net.get(id) ?? 0) - value);
  return net;
};

/** The payer of a settlement reduces their debt; the receiver's credit shrinks. */
export const settlementEffect = (from: string, to: string, amountMinor: number): Effect =>
  new Map([
    [from, amountMinor],
    [to, -amountMinor],
  ]);

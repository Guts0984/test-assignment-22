import fc from 'fast-check';
import { CURRENCY_CODES, MAX_AMOUNT_MINOR } from '../src/money/currency';
import { split } from '../src/money/split';
import type { GoldenGroup } from '../src/golden/compute';

export const uid = (n: number): string => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
export const MEMBERS = Array.from({ length: 20 }, (_, i) => uid(i + 1));

export const amountArbitrary = fc.oneof(
  fc.integer({ min: 1, max: 5 }),
  fc.integer({ min: 1, max: 1_000_000 }),
  fc.integer({ min: 1, max: MAX_AMOUNT_MINOR }),
  fc.constant(MAX_AMOUNT_MINOR),
);

const members = fc.subarray(MEMBERS, { minLength: 1, maxLength: 7 });

export const expenseArbitrary = fc
  .record({
    amountMinor: amountArbitrary,
    payers: members,
    participants: members,
    mode: fc.constantFrom('equal' as const, 'shares' as const, 'exact' as const),
    weights: fc.array(fc.integer({ min: 0, max: 1000 }), { minLength: 7, maxLength: 7 }),
    currency: fc.constantFrom(...CURRENCY_CODES),
    rate: fc.bigInt({ min: 1_000_000n, max: 100_000_000_000n }),
  })
  .map(({ amountMinor, payers, participants, mode, weights, currency, rate }) => {
    // Payers split the amount; a payer who would get nothing is dropped.
    const paid = split(
      amountMinor,
      payers.map((id, i) => ({ id, weight: (weights[i] ?? 0) + 1 })),
    );
    const payerList = [...paid]
      .filter(([, v]) => v > 0)
      .map(([userId, v]) => ({ userId, amountMinor: v }));
    const safe = participants.map((userId, i) => ({
      userId,
      weight: i === 0 ? (weights[i] ?? 0) + 1 : (weights[i] ?? 0),
    }));
    const splitValue =
      mode === 'equal'
        ? { mode, participants: participants.map((userId) => ({ userId })) }
        : mode === 'shares'
          ? { mode, participants: safe }
          : {
              mode,
              participants: [
                ...split(
                  amountMinor,
                  safe.map((p) => ({ id: p.userId, weight: p.weight })),
                ),
              ].map(([userId, v]) => ({ userId, amountMinor: v })),
            };
    return { amountMinor, payers: payerList, split: splitValue, currency, rateE9: String(rate) };
  });

export const groupArbitrary = (maxExpenses: number): fc.Arbitrary<GoldenGroup> =>
  fc.record({
    id: fc.constant(uid(999)),
    base: fc.constantFrom('UAH' as const, 'USD' as const, 'JPY' as const),
    // Keep converted totals inside the safe integer range.
    expenses: fc.array(
      expenseArbitrary.filter((e) => e.amountMinor <= 1_000_000_000),
      { maxLength: maxExpenses },
    ),
  });

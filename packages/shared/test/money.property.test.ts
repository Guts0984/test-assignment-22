import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { applyChange, fullBalances } from '../src/money/balances';
import { expenseEffect, settlementEffect, shares } from '../src/money/effect';
import { formatMoney, parseAmount } from '../src/money/format';
import { convert } from '../src/money/fx';
import { settleUp } from '../src/money/settle-up';
import { split } from '../src/money/split';
import { amountArbitrary, expenseArbitrary, uid } from './arbitraries';

const total = (values: Iterable<number>): number => [...values].reduce((a, b) => a + b, 0);
const RUNS = { numRuns: 5_000 };

describe('split', () => {
  it('gives ₴100 / 3 as 33.34 + 33.33 + 33.33, the extra kopeck to the lowest id', () => {
    const entries = [3, 1, 2].map((n) => ({ id: uid(n), weight: 1 }));
    expect([...split(10_000, entries)]).toEqual([
      [uid(1), 3334],
      [uid(2), 3333],
      [uid(3), 3333],
    ]);
  });

  it('handles 1 kopeck among 3, zero weights and the largest amount', () => {
    const three = [1, 2, 3].map((n) => ({ id: uid(n), weight: 1 }));
    expect([...split(1, three).values()]).toEqual([1, 0, 0]);
    const zeros = [
      { id: uid(1), weight: 0 },
      { id: uid(2), weight: 1 },
    ];
    expect([...split(5, zeros).values()]).toEqual([0, 5]);
    expect(total(split(1_000_000_000_000, three).values())).toBe(1_000_000_000_000);
  });

  it('refuses floats, negatives, duplicates and all-zero weights', () => {
    const one = [{ id: uid(1), weight: 1 }];
    expect(() => split(1.5, one)).toThrow(RangeError);
    expect(() => split(-1, one)).toThrow(RangeError);
    expect(() => split(Number.NaN, one)).toThrow(RangeError);
    expect(() => split(1, [{ id: uid(1), weight: 0.5 }])).toThrow(RangeError);
    expect(() => split(1, [{ id: uid(1), weight: 0 }])).toThrow(RangeError);
    expect(() => split(1, [...one, ...one])).toThrow(RangeError);
  });

  it('property: sums exactly, never depends on input order, stays within 1 of the ideal', () => {
    fc.assert(
      fc.property(
        amountArbitrary,
        fc.array(fc.integer({ min: 0, max: 1_000_000 }), { minLength: 1, maxLength: 12 }),
        fc.integer(),
        (amount, weights, seed) => {
          const entries = weights.map((weight, i) => ({
            id: uid(i + 1),
            weight: i === 0 ? weight + 1 : weight,
          }));
          const shuffled = [...entries].sort(
            (a, b) => ((a.id.charCodeAt(35) * seed) % 7) - ((b.id.charCodeAt(35) * seed) % 7),
          );
          const result = split(amount, entries);
          expect(total(result.values())).toBe(amount);
          expect([...split(amount, shuffled)]).toEqual([...result]);
          expect([...split(amount, [...entries].reverse())]).toEqual([...result]);
          const sum = entries.reduce((a, e) => a + BigInt(e.weight), 0n);
          for (const e of entries) {
            const floor = (BigInt(amount) * BigInt(e.weight)) / sum;
            const got = BigInt(result.get(e.id) ?? -1);
            expect(got === floor || got === floor + 1n).toBe(true);
            if (e.weight === 0) expect(got).toBe(0n);
          }
        },
      ),
      RUNS,
    );
  });
});

describe('fx', () => {
  it('converts with integers and rounds half to even', () => {
    expect(convert(1_000, 'USD', 'UAH', '41500000000')).toBe(41_500);
    expect(convert(500, 'JPY', 'UAH', '275000000')).toBe(13_750);
    expect(convert(10_000, 'UAH', 'JPY', '3636363636')).toBe(364);
    expect(convert(1, 'USD', 'UAH', '500000000')).toBe(0);
    expect(convert(3, 'USD', 'UAH', '500000000')).toBe(2);
  });

  it('is exact where floating point would lose kopecks (product above 2^53)', () => {
    // 999,999,999,999 x 41.500000001 = 41,499,999,999,... exactly, computed independently.
    const amount = 999_999_999_999;
    const rate = 41_500_000_001n;
    const exact = (BigInt(amount) * rate) / 1_000_000_000n;
    const result = convert(amount, 'USD', 'UAH', String(rate));
    expect(BigInt(amount) * rate > BigInt(Number.MAX_SAFE_INTEGER)).toBe(true);
    expect([exact, exact + 1n]).toContain(BigInt(result));
  });

  it('refuses a zero or negative rate and an unsafe result', () => {
    expect(() => convert(1, 'USD', 'UAH', '0')).toThrow(RangeError);
    expect(() => convert(1, 'USD', 'UAH', '-5')).toThrow(RangeError);
    expect(() => convert(1e12, 'JPY', 'UAH', '100000000000000')).toThrow(RangeError);
  });
});

describe('effects, balances and settle-up', () => {
  const expenses = fc.array(expenseArbitrary, { minLength: 1, maxLength: 12 });

  it('property: shares sum to the amount and every effect and balance sums to zero', () => {
    fc.assert(
      fc.property(expenses, (list) => {
        const effects = list.map((e) => expenseEffect(e, e.amountMinor));
        for (const e of list) expect(total(shares(e, e.amountMinor).values())).toBe(e.amountMinor);
        for (const effect of effects) expect(total(effect.values())).toBe(0);
        expect(total(fullBalances(effects).values())).toBe(0);
      }),
      RUNS,
    );
  });

  it('property: incremental updates equal a full recompute after create, edit and delete', () => {
    const operations = fc.array(
      fc.record({ slot: fc.integer({ min: 0, max: 5 }), expense: fc.option(expenseArbitrary) }),
      { maxLength: 25 },
    );
    fc.assert(
      fc.property(operations, (ops) => {
        const live = new Map<number, ReadonlyMap<string, number>>();
        let balances: ReadonlyMap<string, number> = new Map();
        for (const op of ops) {
          const next = op.expense ? expenseEffect(op.expense, op.expense.amountMinor) : undefined;
          balances = applyChange(balances, live.get(op.slot), next);
          if (next) live.set(op.slot, next);
          else live.delete(op.slot);
        }
        const full = fullBalances(live.values());
        for (const id of new Set([...balances.keys(), ...full.keys()])) {
          expect(balances.get(id) ?? 0).toBe(full.get(id) ?? 0);
        }
      }),
      { numRuns: 1_000 },
    );
  });

  it('property: transfers clear every balance with at most n-1 payments, deterministically', () => {
    fc.assert(
      fc.property(expenses, (list) => {
        const balances = fullBalances(list.map((e) => expenseEffect(e, e.amountMinor)));
        const transfers = settleUp(balances);
        const after = fullBalances([
          balances,
          ...transfers.map((t) => settlementEffect(t.from, t.to, t.amountMinor)),
        ]);
        for (const value of after.values()) expect(value).toBe(0);
        const open = [...balances.values()].filter((v) => v !== 0).length;
        expect(transfers.length).toBeLessThanOrEqual(Math.max(0, open - 1));
        expect(transfers.every((t) => t.amountMinor > 0 && t.from !== t.to)).toBe(true);
        const payers = new Set(transfers.map((t) => t.from));
        expect(transfers.some((t) => payers.has(t.to))).toBe(false);
        expect(settleUp(new Map([...balances].reverse()))).toEqual(transfers);
      }),
      RUNS,
    );
  });

  it('collapses exact opposite pairs into one transfer each', () => {
    const balances = new Map([
      [uid(1), -500],
      [uid(2), 300],
      [uid(3), -300],
      [uid(4), 500],
    ]);
    expect(settleUp(balances)).toEqual([
      { from: uid(1), to: uid(4), amountMinor: 500 },
      { from: uid(3), to: uid(2), amountMinor: 300 },
    ]);
  });

  it('refuses balances that do not sum to zero', () => {
    expect(() => settleUp(new Map([[uid(1), 5]]))).toThrow(RangeError);
  });
});

describe('formatting', () => {
  it('formats per currency without floats', () => {
    expect(formatMoney(120_000, 'UAH')).toBe('₴1,200.00');
    expect(formatMoney(-5, 'USD')).toBe('-US$0.05');
    expect(formatMoney(1_000_000, 'JPY')).toBe('¥1,000,000');
  });

  it('parses what a person types and rejects the rest', () => {
    expect(parseAmount('100', 'UAH')).toBe(10_000);
    expect(parseAmount('0,1', 'UAH')).toBe(10);
    expect(parseAmount('1,200.50', 'UAH')).toBe(120_050);
    expect(parseAmount('500', 'JPY')).toBe(500);
    for (const bad of ['', '-1', '1.234', '1e5', 'NaN', '12abc', '1..2', '0x10']) {
      expect(parseAmount(bad, 'UAH')).toBeUndefined();
    }
    expect(parseAmount('1.5', 'JPY')).toBeUndefined();
  });
});

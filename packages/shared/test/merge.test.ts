import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { expenseDataSchema, type ExpenseData } from '../src/schemas/expense';
import { nextFx } from '../src/sync/fx-state';
import { initialStamps, mergeExpense, type FieldStamps } from '../src/sync/merge';
import { mutationSchema } from '../src/sync/protocol';
import { uid } from './arbitraries';

const original: ExpenseData = expenseDataSchema.parse({
  title: 'Dinner',
  category: 'food',
  date: '2026-03-10',
  money: { amountMinor: 10_000, currency: 'UAH' },
  payers: [{ userId: uid(1), amountMinor: 10_000 }],
  split: { mode: 'equal', participants: [{ userId: uid(1) }, { userId: uid(2) }] },
  receiptId: null,
  note: '',
});

type State = { data: ExpenseData; stamps: FieldStamps; version: number };
const start: State = { data: original, stamps: initialStamps(1, 'creator'), version: 1 };
const base = { title: 1, category: 1, money: 1, payers: 1, split: 1, note: 1, date: 1 };

const apply = (state: State, deviceId: string, changes: Partial<ExpenseData>) => {
  const out = mergeExpense({
    current: state.data,
    stamps: state.stamps,
    changes,
    base,
    deviceId,
    nextVersion: state.version + 1,
  });
  return { state: { data: out.data, stamps: out.stamps, version: state.version + 1 }, out };
};

const money = (amountMinor: number): Partial<ExpenseData> => ({
  money: { amountMinor, currency: 'UAH' },
  payers: [{ userId: uid(1), amountMinor }],
});

describe('field merge', () => {
  it('merges edits of different fields in either order', () => {
    const a = { title: 'Supper' };
    const b = { category: 'groceries' as const };
    const ab = apply(apply(start, 'A', a).state, 'B', b);
    const ba = apply(apply(start, 'B', b).state, 'A', a);
    expect(ab.out.conflicts).toEqual([]);
    expect(ba.out.conflicts).toEqual([]);
    expect(ab.state.data).toEqual(ba.state.data);
    expect(ab.state.data).toMatchObject({ title: 'Supper', category: 'groceries' });
  });

  it('keeps the first writer and reports the second, never overwriting silently', () => {
    const second = apply(apply(start, 'A', money(20_000)).state, 'B', money(30_000));
    expect(second.state.data.money.amountMinor).toBe(20_000);
    expect(second.out.applied).toEqual([]);
    expect(second.out.conflicts.map((c) => c.field)).toEqual(['money', 'payers']);
    expect(second.out.conflicts[0]).toMatchObject({
      mine: { amountMinor: 30_000, currency: 'UAH' },
      theirs: { amountMinor: 20_000, currency: 'UAH' },
      version: 2,
    });
  });

  it('applies the independent part of a conflicting edit', () => {
    const second = apply(apply(start, 'A', money(20_000)).state, 'B', {
      ...money(30_000),
      note: 'tip',
    });
    expect(second.state.data.note).toBe('tip');
    expect(second.state.data.money.amountMinor).toBe(20_000);
  });

  it('conflicts the coupled fields when a merge would break the sum rules', () => {
    const exact: Partial<ExpenseData> = {
      split: {
        mode: 'exact',
        participants: [
          { userId: uid(1), amountMinor: 4_000 },
          { userId: uid(2), amountMinor: 6_000 },
        ],
      },
    };
    const second = apply(apply(start, 'A', money(20_000)).state, 'B', exact);
    expect(second.out.conflicts.map((c) => c.field)).toEqual(['split']);
    expect(second.state.data.split.mode).toBe('equal');
  });

  it('never conflicts when both wrote the same value, or with the own earlier edit', () => {
    const first = apply(start, 'A', { title: 'Same' }).state;
    expect(apply(first, 'B', { title: 'Same' }).out.conflicts).toEqual([]);
    const own = apply(first, 'A', { title: 'Mine again' });
    expect(own.out.conflicts).toEqual([]);
    expect(own.state.data.title).toBe('Mine again');
  });

  it('property: every merged document satisfies the expense rules', () => {
    const change = fc.oneof(
      fc.integer({ min: 1, max: 100_000 }).map(money),
      fc.constantFrom('x', 'y').map((title) => ({ title })),
      fc.integer({ min: 0, max: 10_000 }).map((first) => ({
        split: {
          mode: 'exact' as const,
          participants: [
            { userId: uid(1), amountMinor: first },
            { userId: uid(2), amountMinor: 10_000 - first },
          ],
        },
      })),
    );
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.constantFrom('A', 'B', 'C'), change)), (steps) => {
        let state = start;
        for (const [device, changes] of steps) state = apply(state, device, changes).state;
        expect(expenseDataSchema.safeParse(state.data).success).toBe(true);
      }),
      { numRuns: 2_000 },
    );
  });
});

describe('fx state', () => {
  const foreign: ExpenseData = { ...original, money: { amountMinor: 10_000, currency: 'USD' } };
  const fixed = {
    data: foreign,
    fx: {
      status: 'fixed' as const,
      rateE9: '41000000000',
      rateDate: '2026-03-10',
      baseAmountMinor: 410_000,
    },
  };

  it('keeps the fixed rate when only the amount changes', () => {
    const next = nextFx('UAH', { ...foreign, money: { amountMinor: 200, currency: 'USD' } }, fixed);
    expect(next).toMatchObject({ status: 'fixed', rateE9: '41000000000', baseAmountMinor: 8_200 });
  });

  it('is pending for a new foreign expense or a new date or currency', () => {
    expect(nextFx('UAH', foreign).status).toBe('pending');
    expect(nextFx('UAH', { ...foreign, date: '2026-03-11' }, fixed).status).toBe('pending');
    expect(nextFx('EUR', foreign, undefined).baseAmountMinor).toBeNull();
    expect(nextFx('UAH', original).status).toBe('not_needed');
  });
});

describe('mutation schema', () => {
  const create = {
    id: uid(50),
    groupId: uid(60),
    type: 'expense.create',
    expenseId: uid(70),
    data: original,
  };

  it('accepts a well formed mutation', () => {
    expect(mutationSchema.safeParse(create).success).toBe(true);
  });

  it('rejects server-owned and unknown fields, including __proto__', () => {
    for (const extra of [
      { createdBy: uid(2) },
      { version: 9 },
      { fx: { rateE9: '1' } },
      { data: { ...original, baseAmountMinor: 1 } },
    ]) {
      expect(mutationSchema.safeParse({ ...create, ...extra }).success).toBe(false);
    }
    const polluted = JSON.parse(
      `{"__proto__":{"admin":true},"id":"${uid(1)}","groupId":"${uid(2)}","type":"expense.delete","expenseId":"${uid(3)}"}`,
    ) as unknown;
    const parsed = mutationSchema.safeParse(polluted);
    if (parsed.success) expect(Object.keys(parsed.data)).not.toContain('__proto__');
    expect(({} as { admin?: boolean }).admin).toBeUndefined();
  });

  it('rejects bad amounts, dates, currencies and mismatched sums', () => {
    const withMoney = (amountMinor: unknown, currency = 'UAH') => ({
      ...create,
      data: {
        ...original,
        money: { amountMinor, currency },
        payers: [{ userId: uid(1), amountMinor }],
      },
    });
    for (const bad of [-1, 0, 100.5, Number.NaN, '100', 1e13, Infinity]) {
      expect(mutationSchema.safeParse(withMoney(bad)).success).toBe(false);
    }
    expect(mutationSchema.safeParse(withMoney(1, 'BTC')).success).toBe(false);
    for (const date of ['2026-02-30', '10.03.2026', '']) {
      expect(mutationSchema.safeParse({ ...create, data: { ...original, date } }).success).toBe(
        false,
      );
    }
    const mismatch = { ...original, payers: [{ userId: uid(1), amountMinor: 9_999 }] };
    expect(mutationSchema.safeParse({ ...create, data: mismatch }).success).toBe(false);
  });
});

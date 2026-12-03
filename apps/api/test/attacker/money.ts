// The money invariants, read straight from Postgres. Every write-path test ends with this.
import type { Db } from '@kitty/db/client';
import { dataOf, type ExpenseRow, type SettlementRow } from '@kitty/db/records';
import { fullBalances } from '@kitty/shared/money/balances';
import { expenseEffect, settlementEffect, shares, type Effect } from '@kitty/shared/money/effect';
import { expect } from 'vitest';

const nonZero = (map: ReadonlyMap<string, number>) =>
  [...map].filter(([, v]) => v !== 0).sort(([a], [b]) => (a < b ? -1 : 1));
const sum = (values: Iterable<number>) => [...values].reduce((a, b) => a + b, 0);

export const assertMoney = async (db: Db, groupId: string): Promise<Map<string, number>> => {
  const expenses = await db.$queryRaw<ExpenseRow[]>`
    SELECT * FROM expenses WHERE group_id = ${groupId}::uuid AND deleted_at IS NULL`;
  const settlements = await db.$queryRaw<SettlementRow[]>`
    SELECT * FROM settlements WHERE group_id = ${groupId}::uuid AND deleted_at IS NULL`;
  const effects: Effect[] = [];
  for (const row of expenses) {
    const data = dataOf(row);
    expect(Number.isInteger(data.money.amountMinor)).toBe(true);
    expect(sum(data.payers.map((p) => p.amountMinor))).toBe(data.money.amountMinor);
    expect(sum(shares(data, data.money.amountMinor).values())).toBe(data.money.amountMinor);
    if (row.base_amount_minor !== null) {
      effects.push(expenseEffect(data, Number(row.base_amount_minor)));
    }
  }
  for (const s of settlements) {
    effects.push(settlementEffect(s.from_user, s.to_user, Number(s.amount_minor)));
  }
  const stored = new Map(
    (await db.memberBalance.findMany({ where: { groupId } })).map((b) => [
      b.userId,
      Number(b.netMinor),
    ]),
  );
  expect(sum(stored.values())).toBe(0);
  expect(nonZero(stored)).toEqual(nonZero(fullBalances(effects)));
  return stored;
};

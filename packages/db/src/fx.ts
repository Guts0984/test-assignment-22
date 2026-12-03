// Fixes pending exchange rates: once, for the expense date, never again.
import type { Currency } from '@kitty/shared/money/currency';
import { expenseEffect } from '@kitty/shared/money/effect';
import { fixedFx } from '@kitty/shared/sync/fx-state';
import type { Db } from './client';
import { writeLedger } from './ledger';
import { dataOf, type ExpenseRow } from './records';
import type { RateLookup } from './seed/seed';

type Pending = ExpenseRow & { base_currency: string };
type Rate = { rateE9: string; date: string };

const keyOf = (row: Pending): string =>
  `${row.currency.trim()}|${row.base_currency.trim()}|${row.expense_date}`;

/** Cached answer first, so every device and retry sees the same rate for a date. */
const rateFor = async (db: Db, lookup: RateLookup, row: Pending): Promise<Rate | undefined> => {
  const [from, to, date] = [row.currency.trim(), row.base_currency.trim(), row.expense_date];
  const where = {
    fromCurrency_toCurrency_rateDate: { fromCurrency: from, toCurrency: to, rateDate: date },
  };
  const cached = await db.rate.findUnique({ where });
  if (cached) return { rateE9: String(cached.rateE9), date: cached.sourceDate };
  const found = await lookup(from, to, date).catch(() => undefined);
  if (!found) return undefined;
  // First writer wins; read back what is stored.
  await db.$executeRaw`
    INSERT INTO rates_cache (from_currency, to_currency, rate_date, rate_e9, source_date)
    VALUES (${from}, ${to}, ${date}, ${BigInt(found.rateE9)}, ${found.date})
    ON CONFLICT DO NOTHING`;
  const stored = await db.rate.findUnique({ where });
  return stored ? { rateE9: String(stored.rateE9), date: stored.sourceDate } : undefined;
};

const selectPending = (db: Db, groupIds: readonly string[] | null) => db.$queryRaw<Pending[]>`
  SELECT e.*, g.base_currency FROM expenses e JOIN groups g ON g.id = e.group_id
   WHERE e.rate_status = 'pending' AND e.deleted_at IS NULL
     AND (${groupIds === null} OR e.group_id = ANY(${[...(groupIds ?? [])]}::uuid[]))
   ORDER BY e.group_id, e.id LIMIT 2000`;

/** Returns the groups that changed, with their new versions. Safe to run concurrently. */
export const fixPendingRates = async (
  db: Db,
  lookup: RateLookup,
  now: () => Date,
  groupIds: readonly string[] | null = null,
): Promise<Map<string, number>> => {
  const pending = await selectPending(db, groupIds);
  const rates = new Map<string, Rate>();
  for (const row of pending) {
    if (rates.has(keyOf(row))) continue;
    const rate = await rateFor(db, lookup, row);
    if (rate) rates.set(keyOf(row), rate);
  }
  const versions = new Map<string, number>();
  const ready = pending.filter((row) => rates.has(keyOf(row)));
  for (const groupId of new Set(ready.map((row) => row.group_id))) {
    await db.$transaction(async (tx) => {
      const [group] = await tx.$queryRaw<{ version: bigint }[]>`
        SELECT version FROM groups WHERE id = ${groupId}::uuid FOR UPDATE`;
      if (!group) return;
      const ids = ready.filter((row) => row.group_id === groupId).map((row) => row.id);
      // Re-read under the lock: an edit or another worker may have got here first.
      const rows = await tx.$queryRaw<Pending[]>`
        SELECT e.*, ${ready.find((r) => r.group_id === groupId)?.base_currency}::text AS base_currency
          FROM expenses e
         WHERE e.id = ANY(${ids}::uuid[]) AND e.rate_status = 'pending' AND e.deleted_at IS NULL`;
      const version = Number(group.version) + 1;
      const fixed = rows.flatMap((row) => {
        const rate = rates.get(keyOf(row));
        if (!rate) return [];
        const data = dataOf(row);
        const fx = fixedFx(row.base_currency.trim() as Currency, data, rate.rateE9, rate.date);
        return [{ row, data, fx }];
      });
      if (fixed.length === 0) return;
      await tx.$executeRaw`
        UPDATE expenses e SET rate_status = 'fixed', rate_e9 = r.rate_e9, rate_date = r.rate_date,
               base_amount_minor = r.base, version = ${BigInt(version)}, updated_at = ${now()}
          FROM jsonb_to_recordset(${JSON.stringify(
            fixed.map(({ row, fx }) => ({
              id: row.id,
              rate_e9: fx.rateE9,
              rate_date: fx.rateDate,
              base: String(fx.baseAmountMinor),
            })),
          )}::jsonb) AS r(id uuid, rate_e9 bigint, rate_date text, base bigint)
         WHERE e.id = r.id`;
      await writeLedger(
        tx,
        fixed.map(({ row, data, fx }) => ({
          sourceId: row.id,
          groupId,
          effect: expenseEffect(data, fx.baseAmountMinor ?? 0),
        })),
      );
      await tx.$executeRaw`UPDATE groups SET version = ${BigInt(version)} WHERE id = ${groupId}::uuid`;
      versions.set(groupId, version);
    });
  }
  return versions;
};

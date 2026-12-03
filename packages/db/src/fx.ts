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

type Key = { readonly from: string; readonly to: string; readonly date: string };
const LOOKUPS_AT_ONCE = 8;

const parseKey = (key: string): Key => {
  const [from = '', to = '', date = ''] = key.split('|');
  return { from, to, date };
};

const cached = async (db: Db, keys: readonly string[]): Promise<Map<string, Rate>> => {
  const rows = await db.$queryRaw<{ key: string; rate_e9: bigint; source_date: string }[]>`
    SELECT k.key, c.rate_e9, c.source_date FROM rates_cache c
      JOIN jsonb_to_recordset(${JSON.stringify(keys.map((key) => ({ key, ...parseKey(key) })))}::jsonb)
        AS k(key text, "from" text, "to" text, "date" text)
        ON c.from_currency = k."from" AND c.to_currency = k."to" AND c.rate_date = k."date"`;
  return new Map(rows.map((r) => [r.key, { rateE9: String(r.rate_e9), date: r.source_date }]));
};

/**
 * Cached answers first, so every device and retry sees the same rate for a date. Three SQL
 * statements for any number of dates; only the calls to the rates service grow with them.
 */
const ratesFor = async (db: Db, lookup: RateLookup, keys: readonly string[]) => {
  if (keys.length === 0) return new Map<string, Rate>();
  const known = await cached(db, keys);
  const missing = keys.filter((key) => !known.has(key));
  const found: (Key & { rateE9: string; source: string })[] = [];
  for (let i = 0; i < missing.length; i += LOOKUPS_AT_ONCE) {
    await Promise.all(
      missing.slice(i, i + LOOKUPS_AT_ONCE).map(async (key) => {
        const { from, to, date } = parseKey(key);
        const rate = await lookup(from, to, date).catch(() => undefined);
        if (rate) found.push({ from, to, date, rateE9: rate.rateE9, source: rate.date });
      }),
    );
  }
  if (found.length === 0) return known;
  // First writer wins; read back what is stored.
  await db.$executeRaw`
    INSERT INTO rates_cache (from_currency, to_currency, rate_date, rate_e9, source_date)
    SELECT r."from", r."to", r."date", r."rateE9", r."source"
      FROM jsonb_to_recordset(${JSON.stringify(found)}::jsonb)
        AS r("from" text, "to" text, "date" text, "rateE9" bigint, "source" text)
     ON CONFLICT DO NOTHING`;
  return new Map([...known, ...(await cached(db, missing))]);
};

// Rows that could not be fixed move to the back, so they never starve anyone else's.
const selectPending = (db: Db, groupIds: readonly string[] | null, limit: number) =>
  db.$queryRaw<Pending[]>`
    SELECT e.*, g.base_currency FROM expenses e JOIN groups g ON g.id = e.group_id
     WHERE e.rate_status = 'pending' AND e.deleted_at IS NULL
       AND (${groupIds === null} OR e.group_id = ANY(${[...(groupIds ?? [])]}::uuid[]))
     ORDER BY e.rate_tried_at ASC NULLS FIRST, e.id LIMIT ${limit}`;

/** Returns the groups that changed, with their new versions. Safe to run concurrently. */
export const fixPendingRates = async (
  db: Db,
  lookup: RateLookup,
  now: () => Date,
  groupIds: readonly string[] | null = null,
  limit = 2000,
): Promise<Map<string, number>> => {
  const pending = await selectPending(db, groupIds, limit);
  const rates = await ratesFor(db, lookup, [...new Set(pending.map(keyOf))]);
  const unresolved = pending.filter((row) => !rates.has(keyOf(row))).map((row) => row.id);
  if (unresolved.length > 0) {
    await db.$executeRaw`
      UPDATE expenses SET rate_tried_at = ${now()} WHERE id = ANY(${unresolved}::uuid[])`;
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

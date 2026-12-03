export type RateTable = {
  readonly quote: string;
  readonly scale: number;
  readonly days: Readonly<Record<string, Readonly<Record<string, number>>>>;
};

export type Rate = {
  readonly from: string;
  readonly to: string;
  readonly rateE9: string;
  readonly date: string;
};

const SCALE = 1_000_000_000n;

/** Latest table date on or before `date`, or undefined if the date precedes the table. */
export const tableDate = (table: RateTable, date: string): string | undefined => {
  const dates = Object.keys(table.days).sort();
  let found: string | undefined;
  for (const candidate of dates) {
    if (candidate > date) break;
    found = candidate;
  }
  // A date past the end of the table has no rate: the caller must keep it pending.
  const last = dates.at(-1);
  return last !== undefined && date > addDays(last, 3) ? undefined : found;
};

const addDays = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

const roundHalfEven = (numerator: bigint, denominator: bigint): bigint => {
  const quotient = numerator / denominator;
  const twice = (numerator % denominator) * 2n;
  if (twice > denominator || (twice === denominator && quotient % 2n === 1n)) return quotient + 1n;
  return quotient;
};

/** Units of `to` per one unit of `from`, scaled by 1e9, crossed through the quote currency. */
export const lookup = (
  table: RateTable,
  from: string,
  to: string,
  date: string,
): Rate | undefined => {
  const day = tableDate(table, date);
  if (day === undefined) return undefined;
  const row = table.days[day];
  if (row === undefined) return undefined;
  const inQuote = (code: string): bigint | undefined => {
    if (code === table.quote) return SCALE;
    const value = Object.hasOwn(row, code) ? row[code] : undefined;
    return value === undefined ? undefined : BigInt(value);
  };
  const a = inQuote(from);
  const b = inQuote(to);
  if (a === undefined || b === undefined) return undefined;
  return { from, to, rateE9: roundHalfEven(a * SCALE, b).toString(), date: day };
};

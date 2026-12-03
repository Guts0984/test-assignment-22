import { compareIds } from '../canonical';

export type Weighted = { readonly id: string; readonly weight: number };

/**
 * Largest-remainder split. Every entry gets floor(total * weight / sum); the leftover minor
 * units go one each to the largest fractional remainders, ties broken by id ascending.
 * The result never depends on input order and always sums to total.
 */
export const split = (total: number, entries: readonly Weighted[]): ReadonlyMap<string, number> => {
  if (!Number.isSafeInteger(total) || total < 0) throw new RangeError('total must be >= 0 integer');
  if (entries.some((e) => !Number.isSafeInteger(e.weight) || e.weight < 0)) {
    throw new RangeError('weights must be >= 0 integers');
  }
  if (new Set(entries.map((e) => e.id)).size !== entries.length) {
    throw new RangeError('duplicate id');
  }
  const sum = entries.reduce((acc, e) => acc + BigInt(e.weight), 0n);
  if (sum === 0n) throw new RangeError('weights sum to zero');

  const parts = entries.map((e) => {
    const product = BigInt(total) * BigInt(e.weight);
    return { id: e.id, base: product / sum, remainder: product % sum };
  });
  const leftover = BigInt(total) - parts.reduce((acc, p) => acc + p.base, 0n);
  const lucky = new Set(
    [...parts]
      .sort((a, b) =>
        a.remainder === b.remainder ? compareIds(a.id, b.id) : a.remainder > b.remainder ? -1 : 1,
      )
      .slice(0, Number(leftover))
      .map((p) => p.id),
  );
  return new Map(
    [...parts]
      .sort((a, b) => compareIds(a.id, b.id))
      .map((p) => [p.id, Number(p.base) + (lucky.has(p.id) ? 1 : 0)]),
  );
};

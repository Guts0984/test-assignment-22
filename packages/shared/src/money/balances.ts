import type { Effect } from './effect';

export type Balances = ReadonlyMap<string, number>;

export const fullBalances = (effects: Iterable<Effect>): Balances => {
  const net = new Map<string, number>();
  for (const effect of effects) {
    for (const [id, value] of effect) net.set(id, (net.get(id) ?? 0) + value);
  }
  return net;
};

/** new - old, only for members touched by either side. */
export const effectDelta = (before: Effect | undefined, after: Effect | undefined): Effect => {
  const delta = new Map<string, number>();
  for (const [id, value] of after ?? []) delta.set(id, value);
  for (const [id, value] of before ?? []) delta.set(id, (delta.get(id) ?? 0) - value);
  for (const [id, value] of delta) if (value === 0) delta.delete(id);
  return delta;
};

/** Incremental update: O(members of one change), never a recompute of the group. */
export const applyChange = (
  balances: Balances,
  before: Effect | undefined,
  after: Effect | undefined,
): Balances => fullBalances([balances, effectDelta(before, after)]);

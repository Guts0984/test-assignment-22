// What a push says. Pure: the same events always produce the same words and link.
import type { Currency } from '@kitty/shared/money/currency';
import { formatMoney } from '@kitty/shared/money/format';

export type PushItem = {
  readonly expenseId: string;
  readonly actorName: string;
  readonly title: string;
  readonly shareMinor: number;
  readonly currency: Currency;
};

export type PushText = { readonly title: string; readonly body: string; readonly url: string };

const names = (items: readonly PushItem[]): string => {
  const unique = [...new Set(items.map((i) => i.actorName))];
  const last = unique.pop() ?? '';
  return unique.length === 0 ? last : `${unique.join(', ')} and ${last}`;
};

/** One total per currency: amounts in different currencies are never added up. */
const totals = (items: readonly PushItem[]): string =>
  [...new Set(items.map((i) => i.currency))]
    .sort()
    .map((currency) =>
      formatMoney(
        items.filter((i) => i.currency === currency).reduce((sum, i) => sum + i.shareMinor, 0),
        currency,
      ),
    )
    .join(' + ');

export const pushText = (
  group: { id: string; name: string },
  items: readonly [PushItem, ...PushItem[]],
): PushText => {
  const [first] = items;
  const base = `kitty://group/${group.id}`;
  return items.length === 1
    ? {
        title: group.name,
        body: `${first.actorName} added "${first.title}" — your share ${totals(items)}`,
        url: `${base}/expense/${first.expenseId}`,
      }
    : {
        title: group.name,
        body: `${names(items)} added ${items.length} expenses in "${group.name}" — your share ${totals(items)}`,
        url: base,
      };
};

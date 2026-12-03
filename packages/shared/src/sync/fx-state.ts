import type { Currency } from '../money/currency';
import { convert } from '../money/fx';
import type { ExpenseData } from '../schemas/expense';
import type { Fx } from './protocol';

/**
 * FX state after a change, without a new rate lookup. The fixed rate is kept while currency
 * and date stay the same; otherwise the expense is pending until the server fixes a rate.
 */
export const nextFx = (
  base: Currency,
  next: ExpenseData,
  previous?: { readonly data: ExpenseData; readonly fx: Fx },
): Fx => {
  if (next.money.currency === base) {
    return {
      status: 'not_needed',
      rateE9: null,
      rateDate: null,
      baseAmountMinor: next.money.amountMinor,
    };
  }
  if (
    previous?.fx.status === 'fixed' &&
    previous.fx.rateE9 !== null &&
    previous.data.money.currency === next.money.currency &&
    previous.data.date === next.date
  ) {
    return fixedFx(base, next, previous.fx.rateE9, previous.fx.rateDate ?? next.date);
  }
  return { status: 'pending', rateE9: null, rateDate: null, baseAmountMinor: null };
};

export const fixedFx = (
  base: Currency,
  data: ExpenseData,
  rateE9: string,
  rateDate: string,
): Fx => ({
  status: 'fixed',
  rateE9,
  rateDate,
  baseAmountMinor: convert(data.money.amountMinor, data.money.currency, base, rateE9),
});

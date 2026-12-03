import { CURRENCIES, type Currency } from './currency';

/** Rates are integers: units of the base currency per one unit of the expense currency x 1e9. */
export const RATE_SCALE = 1_000_000_000n;

export const roundHalfEven = (numerator: bigint, denominator: bigint): bigint => {
  const quotient = numerator / denominator;
  const twice = (numerator % denominator) * 2n;
  if (twice > denominator || (twice === denominator && quotient % 2n === 1n)) return quotient + 1n;
  return quotient;
};

export const convert = (
  amountMinor: number,
  from: Currency,
  to: Currency,
  rateE9: string,
): number => {
  const rate = BigInt(rateE9);
  if (rate <= 0n) throw new RangeError('rate must be positive');
  const numerator = BigInt(amountMinor) * rate * 10n ** BigInt(CURRENCIES[to].exponent);
  const denominator = RATE_SCALE * 10n ** BigInt(CURRENCIES[from].exponent);
  const result = Number(roundHalfEven(numerator, denominator));
  if (!Number.isSafeInteger(result)) throw new RangeError('converted amount out of range');
  return result;
};

// ISO 4217 minor-unit exponents for the supported currencies.
export const CURRENCIES = {
  UAH: { exponent: 2, symbol: '₴' },
  USD: { exponent: 2, symbol: 'US$' },
  EUR: { exponent: 2, symbol: '€' },
  PLN: { exponent: 2, symbol: 'zł' },
  GBP: { exponent: 2, symbol: '£' },
  JPY: { exponent: 0, symbol: '¥' },
} as const;

export type Currency = keyof typeof CURRENCIES;
export const CURRENCY_CODES = Object.keys(CURRENCIES) as readonly Currency[];

/** Largest accepted amount in minor units. */
export const MAX_AMOUNT_MINOR = 1_000_000_000_000;

import { CURRENCIES, type Currency } from './currency';

const group = (digits: string): string => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** Digits only, without a symbol: 120000 UAH -> "1,200.00". Integer string operations only. */
export const formatDigits = (minor: number, currency: Currency): string => {
  const { exponent } = CURRENCIES[currency];
  const digits = String(Math.abs(minor)).padStart(exponent + 1, '0');
  const whole = group(digits.slice(0, digits.length - exponent));
  return exponent === 0 ? whole : `${whole}.${digits.slice(-exponent)}`;
};

export const formatMoney = (minor: number, currency: Currency): string =>
  `${minor < 0 ? '-' : ''}${CURRENCIES[currency].symbol}${formatDigits(minor, currency)}`;

/** Parses user input like "1,200.5" into minor units; undefined if it is not a valid amount. */
export const parseAmount = (input: string, currency: Currency): number | undefined => {
  const { exponent } = CURRENCIES[currency];
  const text = input.trim().replace(/\s/g, '');
  const normalized = /^\d{1,3}(,\d{3})+(\.\d*)?$/.test(text)
    ? text.replace(/,/g, '')
    : text.replace(',', '.');
  const match = /^(\d{1,13})(?:\.(\d*))?$/.exec(normalized);
  if (!match) return undefined;
  const fraction = match[2] ?? '';
  if (fraction.length > exponent) return undefined;
  const minor = Number(`${match[1] ?? ''}${fraction.padEnd(exponent, '0')}`);
  return Number.isSafeInteger(minor) ? minor : undefined;
};

import { z } from 'zod';
import { CURRENCY_CODES, MAX_AMOUNT_MINOR, type Currency } from '../money/currency';

export const idSchema = z.uuid();
export const currencySchema = z.enum(CURRENCY_CODES as [Currency, ...Currency[]]);
export const amountSchema = z.number().int().positive().max(MAX_AMOUNT_MINOR);
/** Any calendar date. Stored data is read with this, so old rows always stay readable. */
export const dateSchema = z.iso.date();

/** Dates a new change may set; years like 0000 or 9999 are typing mistakes. */
export const MIN_DATE = '2000-01-01';
export const MAX_DATE = '2099-12-31';
export const dateInRange = (value: string): boolean => value >= MIN_DATE && value <= MAX_DATE;

/** Trimmed single-line text without control characters. */
export const textSchema = (max: number, min = 1) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((value) => !/\p{Cc}/u.test(value), 'control_characters');

/** Like textSchema, but line breaks are allowed. CRLF is stored as LF. */
export const multilineTextSchema = (max: number) =>
  z
    .string()
    .overwrite((value) => value.replace(/\r\n?/g, '\n').trim())
    .max(max)
    .refine((value) => !/\p{Cc}/u.test(value.replaceAll('\n', '')), 'control_characters');

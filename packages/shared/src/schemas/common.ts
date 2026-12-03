import { z } from 'zod';
import { CURRENCY_CODES, MAX_AMOUNT_MINOR, type Currency } from '../money/currency';

export const idSchema = z.uuid();
export const currencySchema = z.enum(CURRENCY_CODES as [Currency, ...Currency[]]);
export const amountSchema = z.number().int().positive().max(MAX_AMOUNT_MINOR);
export const dateSchema = z.iso.date();

/** Trimmed single-line text without control characters. */
export const textSchema = (max: number, min = 1) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((value) => !/\p{Cc}/u.test(value), 'control_characters');

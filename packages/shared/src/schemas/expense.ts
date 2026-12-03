import { z } from 'zod';
import { compareIds } from '../canonical';
import {
  amountSchema,
  currencySchema,
  dateSchema,
  idSchema,
  multilineTextSchema,
  textSchema,
} from './common';

export const CATEGORIES = [
  'food',
  'transport',
  'lodging',
  'groceries',
  'entertainment',
  'utilities',
  'shopping',
  'other',
] as const;

export const MAX_PARTICIPANTS = 100;
export const MAX_WEIGHT = 1_000_000;

const list = <T extends z.ZodType<{ userId: string }>>(item: T) =>
  z
    .array(item)
    .min(1)
    .max(MAX_PARTICIPANTS)
    .refine(
      (items) => new Set(items.map((i) => i.userId)).size === items.length,
      'duplicate_member',
    )
    // Canonical order, so equal values compare equal whatever order a phone sent them in.
    .overwrite((items) => [...items].sort((a, b) => compareIds(a.userId, b.userId)));

export const payersSchema = list(z.strictObject({ userId: idSchema, amountMinor: amountSchema }));

export const splitSchema = z.discriminatedUnion('mode', [
  z.strictObject({
    mode: z.literal('equal'),
    participants: list(z.strictObject({ userId: idSchema })),
  }),
  z.strictObject({
    mode: z.literal('shares'),
    participants: list(
      z.strictObject({ userId: idSchema, weight: z.number().int().min(0).max(MAX_WEIGHT) }),
    ),
  }),
  z.strictObject({
    mode: z.literal('exact'),
    participants: list(
      z.strictObject({ userId: idSchema, amountMinor: amountSchema.or(z.literal(0)) }),
    ),
  }),
]);

export const moneySchema = z.strictObject({ amountMinor: amountSchema, currency: currencySchema });

/** Each key is one independently mergeable field with its own version. */
export const expenseFieldSchemas = {
  title: textSchema(120),
  category: z.enum(CATEGORIES),
  date: dateSchema,
  money: moneySchema,
  payers: payersSchema,
  split: splitSchema,
  receiptId: idSchema.nullable(),
  note: multilineTextSchema(500),
} as const;

export const EXPENSE_FIELDS = Object.keys(expenseFieldSchemas) as readonly ExpenseField[];
export type ExpenseField = keyof typeof expenseFieldSchemas;
export const expenseFieldSchema = z.enum(
  Object.keys(expenseFieldSchemas) as [ExpenseField, ...ExpenseField[]],
);

const shape = z.strictObject(expenseFieldSchemas);
export type ExpenseData = z.infer<typeof shape>;

const sum = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0);

/** Cross-field rules; returns the failing path and issue. */
export const expenseIssues = (data: ExpenseData): { path: string; issue: string }[] => {
  const issues: { path: string; issue: string }[] = [];
  if (sum(data.payers.map((p) => p.amountMinor)) !== data.money.amountMinor) {
    issues.push({ path: 'payers', issue: 'PAYERS_SUM_MISMATCH' });
  }
  if (data.split.mode === 'exact') {
    if (sum(data.split.participants.map((p) => p.amountMinor)) !== data.money.amountMinor) {
      issues.push({ path: 'split', issue: 'SPLIT_SUM_MISMATCH' });
    }
  }
  if (data.split.mode === 'shares' && data.split.participants.every((p) => p.weight === 0)) {
    issues.push({ path: 'split', issue: 'SPLIT_WEIGHTS_ZERO' });
  }
  return issues;
};

export const expenseDataSchema = shape.superRefine((data, ctx) => {
  for (const { path, issue } of expenseIssues(data)) {
    ctx.addIssue({ code: 'custom', path: [path], message: issue });
  }
});

export const expenseMemberIds = (data: Partial<ExpenseData>): string[] => [
  ...new Set([
    ...(data.payers ?? []).map((p) => p.userId),
    ...(data.split?.participants ?? []).map((p) => p.userId),
  ]),
];

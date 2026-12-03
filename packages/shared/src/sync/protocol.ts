import { z } from 'zod';
import { errorCodeSchema } from '../errors/codes';
import {
  amountSchema,
  currencySchema,
  dateInRange,
  dateSchema,
  idSchema,
  textSchema,
} from '../schemas/common';
import { expenseDataSchema, expenseFieldSchema, expenseFieldSchemas } from '../schemas/expense';

export const SYNC_MAX_BATCH = 500;

const envelope = { id: idSchema, groupId: idSchema };
const version = z.number().int().min(0);

const f = expenseFieldSchemas;
export const expenseChangesSchema = z
  .strictObject({
    title: f.title.optional(),
    category: f.category.optional(),
    date: f.date.optional(),
    money: f.money.optional(),
    payers: f.payers.optional(),
    split: f.split.optional(),
    receiptId: f.receiptId.optional(),
    note: f.note.optional(),
  })
  .refine((changes) => Object.keys(changes).length > 0, 'empty_changes');

export const mutationSchema = z.discriminatedUnion('type', [
  z.strictObject({
    ...envelope,
    type: z.literal('group.create'),
    name: textSchema(80),
    baseCurrency: currencySchema,
  }),
  z.strictObject({
    ...envelope,
    type: z.literal('expense.create'),
    expenseId: idSchema,
    data: expenseDataSchema,
  }),
  z.strictObject({
    ...envelope,
    type: z.literal('expense.update'),
    expenseId: idSchema,
    changes: expenseChangesSchema,
    /** Field versions the author saw when editing. */
    base: z.partialRecord(expenseFieldSchema, version),
  }),
  z.strictObject({ ...envelope, type: z.literal('expense.delete'), expenseId: idSchema }),
  z.strictObject({
    ...envelope,
    type: z.literal('settlement.create'),
    settlementId: idSchema,
    from: idSchema,
    to: idSchema,
    amountMinor: amountSchema,
  }),
  z.strictObject({ ...envelope, type: z.literal('settlement.delete'), settlementId: idSchema }),
]);
export type Mutation = z.infer<typeof mutationSchema>;

// Items are validated one by one, so one bad mutation never rejects the whole batch.
export const pushRequestSchema = z.strictObject({
  deviceId: idSchema,
  mutations: z
    .array(z.looseObject({ id: idSchema }))
    .min(1)
    .max(SYNC_MAX_BATCH),
});
export type PushRequest = { deviceId: string; mutations: readonly unknown[] };

export const conflictSchema = z.strictObject({
  field: expenseFieldSchema,
  mine: z.unknown(),
  theirs: z.unknown(),
  version,
});
export type FieldConflict = z.infer<typeof conflictSchema>;

export const MAX_RESULT_DETAILS = 5;

export const mutationResultSchema = z.strictObject({
  id: idSchema,
  status: z.enum(['applied', 'conflict', 'rejected']),
  /** True when this is the stored answer of an earlier request with the same key. */
  replayed: z.boolean(),
  code: errorCodeSchema.optional(),
  /** For VALIDATION_FAILED: which fields failed (at most MAX_RESULT_DETAILS). */
  details: z
    .array(z.strictObject({ path: z.string(), issue: z.string() }))
    .max(MAX_RESULT_DETAILS)
    .optional(),
  conflicts: z.array(conflictSchema).optional(),
});
export type MutationResult = z.infer<typeof mutationResultSchema>;

export const fxSchema = z.strictObject({
  status: z.enum(['not_needed', 'pending', 'fixed']),
  rateE9: z.string().regex(/^\d+$/).nullable(),
  rateDate: dateSchema.nullable(),
  baseAmountMinor: z.number().int().min(0).nullable(),
});
export type Fx = z.infer<typeof fxSchema>;

export const expenseRecordSchema = z.strictObject({
  id: idSchema,
  groupId: idSchema,
  data: expenseDataSchema,
  createdBy: idSchema,
  createdAt: z.string(),
  version,
  fieldVersions: z.partialRecord(expenseFieldSchema, version),
  fx: fxSchema,
  deletedAt: z.string().nullable(),
});
export type ExpenseRecord = z.infer<typeof expenseRecordSchema>;

export const settlementRecordSchema = z.strictObject({
  id: idSchema,
  groupId: idSchema,
  from: idSchema,
  to: idSchema,
  amountMinor: amountSchema,
  createdBy: idSchema,
  createdAt: z.string(),
  version,
  deletedAt: z.string().nullable(),
});
export type SettlementRecord = z.infer<typeof settlementRecordSchema>;

export const memberRecordSchema = z.strictObject({
  userId: idSchema,
  displayName: z.string(),
  role: z.enum(['owner', 'member']),
  active: z.boolean(),
});

export const groupRecordSchema = z.strictObject({
  id: idSchema,
  name: z.string(),
  baseCurrency: currencySchema,
  ownerId: idSchema,
  version,
  members: z.array(memberRecordSchema),
});
export type GroupRecord = z.infer<typeof groupRecordSchema>;

export const historyRecordSchema = z.strictObject({
  id: z.string(),
  groupId: idSchema,
  entityId: idSchema,
  entityType: z.enum(['expense', 'settlement', 'member']),
  action: z.enum(['created', 'updated', 'deleted']),
  actorId: idSchema,
  at: z.string(),
  version,
  changes: z.array(z.strictObject({ field: z.string(), old: z.unknown(), new: z.unknown() })),
});
export type HistoryRecord = z.infer<typeof historyRecordSchema>;

export const snapshotSchema = z.strictObject({
  groups: z.array(groupRecordSchema),
  expenses: z.array(expenseRecordSchema),
  settlements: z.array(settlementRecordSchema),
  history: z.array(historyRecordSchema),
});
export type Snapshot = z.infer<typeof snapshotSchema>;

export const pushResponseSchema = z.strictObject({
  results: z.array(mutationResultSchema),
  /** Current server state of every entity the batch touched. Does not move cursors. */
  snapshot: snapshotSchema,
});
export type PushResponse = z.infer<typeof pushResponseSchema>;

export const pullRequestSchema = z.strictObject({
  /** "Changes after N" per group the device already has. */
  cursors: z.record(idSchema, version),
});
export type PullRequest = z.infer<typeof pullRequestSchema>;

export const pullResponseSchema = snapshotSchema.extend({
  revokedGroupIds: z.array(idSchema),
  cursors: z.record(idSchema, version),
});
export type PullResponse = z.infer<typeof pullResponseSchema>;

/** The date a mutation sets, if any. */
const dateSet = (m: Mutation): string | undefined =>
  m.type === 'expense.create'
    ? m.data.date
    : m.type === 'expense.update'
      ? m.changes.date
      : undefined;

/** What the server accepts as new input: stored rows may predate this rule. */
export const mutationInputSchema = mutationSchema.superRefine((m, ctx) => {
  const date = dateSet(m);
  if (date !== undefined && !dateInRange(date)) {
    const parent = m.type === 'expense.create' ? 'data' : 'changes';
    ctx.addIssue({ code: 'custom', path: [parent, 'date'], message: 'date_out_of_range' });
  }
});

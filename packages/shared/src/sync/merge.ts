import { canonical } from '../canonical';
import {
  EXPENSE_FIELDS,
  expenseIssues,
  type ExpenseData,
  type ExpenseField,
} from '../schemas/expense';
import type { FieldConflict } from './protocol';

/** Version and device that last wrote a field. */
export type FieldStamp = { readonly v: number; readonly d: string };
export type FieldStamps = Readonly<Partial<Record<ExpenseField, FieldStamp>>>;

/** These fields constrain each other, so they are accepted or conflicted together. */
const COUPLED: readonly ExpenseField[] = ['money', 'payers', 'split'];

export type MergeInput = {
  readonly current: ExpenseData;
  readonly stamps: FieldStamps;
  readonly changes: Partial<ExpenseData>;
  readonly base: Readonly<Partial<Record<ExpenseField, number>>>;
  readonly deviceId: string;
  readonly nextVersion: number;
};

export type MergeOutput = {
  readonly data: ExpenseData;
  readonly stamps: FieldStamps;
  readonly applied: readonly ExpenseField[];
  readonly conflicts: readonly FieldConflict[];
};

const same = (a: unknown, b: unknown): boolean => canonical(a) === canonical(b);

const pick = (data: Partial<ExpenseData>, fields: readonly ExpenseField[]): Partial<ExpenseData> =>
  Object.fromEntries(fields.map((f) => [f, data[f]])) as Partial<ExpenseData>;

/**
 * Field-level merge. A field conflicts when another device wrote it after the version the
 * author saw and the values differ. Nothing is ever overwritten silently.
 */
export const mergeExpense = (input: MergeInput): MergeOutput => {
  const { current, stamps, changes, base, deviceId, nextVersion } = input;
  const changed = EXPENSE_FIELDS.filter(
    (field) => changes[field] !== undefined && !same(changes[field], current[field]),
  );
  const stale = new Set(
    changed.filter((field) => {
      const stamp = stamps[field];
      return stamp !== undefined && stamp.v > (base[field] ?? 0) && stamp.d !== deviceId;
    }),
  );

  const candidate = {
    ...current,
    ...pick(
      changes,
      changed.filter((f) => !stale.has(f)),
    ),
  };
  const coupledChanged = changed.filter((f) => COUPLED.includes(f));
  if (coupledChanged.some((f) => stale.has(f)) || expenseIssues(candidate).length > 0) {
    for (const field of coupledChanged) stale.add(field);
  }

  const applied = changed.filter((f) => !stale.has(f));
  const data = { ...current, ...pick(changes, applied) };
  return {
    data,
    stamps: {
      ...stamps,
      ...Object.fromEntries(applied.map((f) => [f, { v: nextVersion, d: deviceId }])),
    },
    applied,
    conflicts: changed
      .filter((f) => stale.has(f))
      .map((field) => ({
        field,
        mine: changes[field],
        theirs: current[field],
        version: stamps[field]?.v ?? 0,
      })),
  };
};

export const initialStamps = (version: number, deviceId: string): FieldStamps =>
  Object.fromEntries(EXPENSE_FIELDS.map((f) => [f, { v: version, d: deviceId }]));

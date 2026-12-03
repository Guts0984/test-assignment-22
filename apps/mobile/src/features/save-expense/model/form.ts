// The expense form as strings the person types, converted to validated integer amounts.
import { CURRENCIES, type Currency } from '@kitty/shared/money/currency';
import { formatDigits, parseAmount } from '@kitty/shared/money/format';
import { split } from '@kitty/shared/money/split';
import { splitWeights } from '@kitty/shared/money/effect';
import {
  expenseDataSchema,
  type CATEGORIES,
  type ExpenseData,
} from '@kitty/shared/schemas/expense';
import { err, ok, type Result } from '@kitty/shared/result';
import { dateInRange } from '@kitty/shared/schemas/common';

export type SplitMode = ExpenseData['split']['mode'];

export type Person = {
  userId: string;
  paid: boolean;
  paidAmount: string;
  included: boolean;
  weight: string;
  exact: string;
};

export type ExpenseForm = {
  title: string;
  amount: string;
  currency: Currency;
  date: string;
  category: (typeof CATEGORIES)[number];
  note: string;
  splitMode: SplitMode;
  people: Person[];
};

export type FormErrors = Partial<
  Record<'title' | 'amount' | 'date' | 'payers' | 'split' | 'note', string>
>;

const plain = (minor: number, currency: Currency): string =>
  formatDigits(minor, currency).replace(/,/g, '');

const person = (userId: string, me: string): Person => ({
  userId,
  paid: userId === me,
  paidAmount: '',
  included: true,
  weight: '1',
  exact: '',
});

export const emptyForm = (input: {
  members: readonly string[];
  me: string;
  currency: Currency;
  today: string;
}): ExpenseForm => ({
  title: '',
  amount: '',
  currency: input.currency,
  date: input.today,
  category: 'food',
  note: '',
  splitMode: 'equal',
  people: input.members.map((id) => person(id, input.me)),
});

export const formFromData = (data: ExpenseData, members: readonly string[]): ExpenseForm => {
  const everyone = [
    ...new Set([
      ...members,
      ...data.payers.map((p) => p.userId),
      ...data.split.participants.map((p) => p.userId),
    ]),
  ];
  const { currency } = data.money;
  return {
    title: data.title,
    amount: plain(data.money.amountMinor, currency),
    currency,
    date: data.date,
    category: data.category,
    note: data.note,
    splitMode: data.split.mode,
    people: everyone.map((userId) => {
      const payer = data.payers.find((p) => p.userId === userId);
      const part = data.split.participants.find((p) => p.userId === userId);
      return {
        userId,
        paid: Boolean(payer),
        paidAmount: payer ? plain(payer.amountMinor, currency) : '',
        included: Boolean(part),
        weight: part && 'weight' in part ? String(part.weight) : '1',
        exact: part && 'amountMinor' in part ? plain(Number(part.amountMinor), currency) : '',
      };
    }),
  };
};

const ISSUE_TEXT: Record<string, string> = {
  PAYERS_SUM_MISMATCH: 'What was paid must add up to the amount.',
  SPLIT_SUM_MISMATCH: 'The exact amounts must add up to the amount.',
  SPLIT_WEIGHTS_ZERO: 'At least one share must be above zero.',
};
const FIELD_TEXT: Record<string, [keyof FormErrors, string]> = {
  title: ['title', 'Enter a title.'],
  money: ['amount', 'Enter an amount.'],
  date: ['date', 'Use the format YYYY-MM-DD.'],
  payers: ['payers', 'Choose who paid.'],
  split: ['split', 'Choose who shares this.'],
  note: ['note', 'The note is too long.'],
};

const participants = (form: ExpenseForm) => {
  const included = form.people.filter((p) => p.included);
  if (form.splitMode === 'equal') return included.map((p) => ({ userId: p.userId }));
  if (form.splitMode === 'shares') {
    return included.map((p) => ({
      userId: p.userId,
      weight: /^\d{1,7}$/.test(p.weight.trim()) ? Number(p.weight.trim()) : -1,
    }));
  }
  return included.map((p) => ({
    userId: p.userId,
    amountMinor: p.exact.trim() === '' ? 0 : (parseAmount(p.exact, form.currency) ?? -1),
  }));
};

export const toExpenseData = (
  form: ExpenseForm,
  receiptId: string | null,
): Result<ExpenseData, FormErrors> => {
  const amountMinor = parseAmount(form.amount, form.currency) ?? 0;
  const paid = form.people.filter((p) => p.paid);
  // One payer paid everything; with several, each amount is typed.
  const payers = paid.map((p) => ({
    userId: p.userId,
    amountMinor: paid.length === 1 ? amountMinor : (parseAmount(p.paidAmount, form.currency) ?? 0),
  }));
  const parsed = expenseDataSchema.safeParse({
    title: form.title,
    category: form.category,
    date: form.date,
    money: { amountMinor, currency: form.currency },
    payers,
    split: { mode: form.splitMode, participants: participants(form) },
    receiptId,
    note: form.note,
  });
  if (parsed.success && dateInRange(parsed.data.date)) return ok(parsed.data);
  if (parsed.success) return err({ date: 'Use a date between 2000 and 2099.' });
  const errors: FormErrors = {};
  for (const issue of parsed.error.issues) {
    const [key, message] = FIELD_TEXT[String(issue.path[0])] ?? ['title', 'Check the form.'];
    errors[key] ??= ISSUE_TEXT[issue.message] ?? message;
  }
  return err(errors);
};

/** What each person would owe, shown while typing. */
export const preview = (form: ExpenseForm): ReadonlyMap<string, number> => {
  const result = toExpenseData(
    {
      ...form,
      title: form.title || '·',
      people: form.people.map((p) => ({ ...p, paid: p.userId === form.people[0]?.userId })),
    },
    null,
  );
  if (!result.ok) return new Map();
  const { money, split: how } = result.value;
  return split(money.amountMinor, splitWeights(how));
};

export const symbolOf = (currency: Currency): string => CURRENCIES[currency].symbol;

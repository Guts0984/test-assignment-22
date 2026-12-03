// Field values as people read them, for history and the conflict screen.
import { formatMoney } from '@kitty/shared/money/format';
import type { Currency } from '@kitty/shared/money/currency';
import type { ExpenseData, ExpenseField } from '@kitty/shared/schemas/expense';

export const FIELD_LABELS: Record<string, string> = {
  title: 'Title',
  category: 'Category',
  date: 'Date',
  money: 'Amount',
  amount: 'Amount',
  payers: 'Paid by',
  split: 'Split',
  receiptId: 'Receipt',
  note: 'Note',
};

type NameOf = (userId: string) => string;

export const describeValue = (
  field: ExpenseField | string,
  value: unknown,
  nameOf: NameOf,
  currency: Currency,
): string => {
  if (value === null || value === undefined || value === '') return '—';
  if (field === 'money') {
    const money = value as ExpenseData['money'];
    return formatMoney(money.amountMinor, money.currency);
  }
  if (field === 'amount') return formatMoney(value as number, currency);
  if (field === 'payers') {
    return (value as ExpenseData['payers'])
      .map((p) => `${nameOf(p.userId)} ${formatMoney(p.amountMinor, currency)}`)
      .join(', ');
  }
  if (field === 'split') {
    const split = value as ExpenseData['split'];
    const people = split.participants.map((p) => {
      if ('weight' in p) return `${nameOf(p.userId)} ×${p.weight}`;
      if ('amountMinor' in p) return `${nameOf(p.userId)} ${formatMoney(p.amountMinor, currency)}`;
      return nameOf(p.userId);
    });
    return `${split.mode}: ${people.join(', ')}`;
  }
  if (field === 'receiptId') return 'Photo attached';
  return String(value);
};

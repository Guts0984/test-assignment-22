import { useCallback, useState, type ReactNode } from 'react';
import { useController, useForm } from 'react-hook-form';
import { CURRENCY_CODES } from '@kitty/shared/money/currency';
import { CATEGORIES } from '@kitty/shared/schemas/expense';
import { perf } from '@/shared/perf';
import { Button, Input, Row, Txt } from '@/shared/ui/kit';
import {
  preview,
  toExpenseData,
  type ExpenseForm as Values,
  type FormErrors,
  type Person,
} from '../model/form';
import { PersonRow } from './person-row';
import type { ExpenseData } from '@kitty/shared/schemas/expense';

type Props = {
  initial: Values;
  receiptId: string | null;
  nameOf: (userId: string) => string;
  onSubmit: (data: ExpenseData) => Promise<void>;
  /** Slot for the receipt picker, which belongs to another feature. */
  children?: ReactNode;
};

const choices = <T extends string>(all: readonly T[], current: T, pick: (value: T) => void) => (
  <Row>
    {all.map((value) => (
      <Button
        key={value}
        testID={`choice-${value}`}
        kind="secondary"
        label={value}
        selected={value === current}
        onPress={() => pick(value)}
      />
    ))}
  </Row>
);

export function ExpenseFormView({ initial, receiptId, nameOf, onSubmit, children }: Props) {
  const { control, watch, setValue, getValues } = useForm<Values>({ defaultValues: initial });
  const [errors, setErrors] = useState<FormErrors>({});
  const [busy, setBusy] = useState(false);
  const values = watch();
  const title = useController({ control, name: 'title' }).field;
  const amount = useController({ control, name: 'amount' }).field;
  const date = useController({ control, name: 'date' }).field;
  const note = useController({ control, name: 'note' }).field;
  const shares = preview(values);
  const severalPayers = values.people.filter((p) => p.paid).length > 1;

  const change = useCallback(
    (index: number, patch: Partial<Person>) => {
      const people = getValues('people');
      setValue(
        'people',
        people.map((p, i) => (i === index ? { ...p, ...patch } : p)),
      );
    },
    [getValues, setValue],
  );

  const submit = async (): Promise<void> => {
    const result = toExpenseData(getValues(), receiptId);
    if (!result.ok) return setErrors(result.error);
    setErrors({});
    setBusy(true);
    perf.start('balances-update');
    await onSubmit(result.value);
  };

  return (
    <>
      <Input
        testID="title"
        label="Title"
        value={title.value}
        onChangeText={title.onChange}
        error={errors.title}
      />
      <Input
        testID="amount"
        label="Amount"
        value={amount.value}
        onChangeText={amount.onChange}
        keyboardType="decimal-pad"
        error={errors.amount}
      />
      {choices(CURRENCY_CODES, values.currency, (v) => setValue('currency', v))}
      <Input
        testID="date"
        label="Date (YYYY-MM-DD)"
        value={date.value}
        onChangeText={date.onChange}
        error={errors.date}
      />
      <Txt variant="small" tone="muted">
        Category
      </Txt>
      {choices(CATEGORIES, values.category, (v) => setValue('category', v))}
      <Txt variant="small" tone="muted">
        How to split
      </Txt>
      {choices(['equal', 'shares', 'exact'] as const, values.splitMode, (v) =>
        setValue('splitMode', v),
      )}
      {errors.payers ? <Txt tone="danger">{errors.payers}</Txt> : null}
      {errors.split ? <Txt tone="danger">{errors.split}</Txt> : null}
      {values.people.map((person, index) => (
        <PersonRow
          key={person.userId}
          index={index}
          name={nameOf(person.userId)}
          person={person}
          mode={values.splitMode}
          currency={values.currency}
          severalPayers={severalPayers}
          share={shares.get(person.userId)}
          onChange={change}
        />
      ))}
      <Input
        testID="note"
        label="Note"
        multiline
        value={note.value}
        onChangeText={note.onChange}
        error={errors.note}
      />
      {children}
      <Button testID="save-expense" label="Save" disabled={busy} onPress={() => void submit()} />
    </>
  );
}

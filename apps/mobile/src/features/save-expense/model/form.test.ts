import { shares } from '@kitty/shared/money/effect';
import { emptyForm, formFromData, preview, toExpenseData, type ExpenseForm } from './form';

const ids = [
  '11111111-1111-4111-8111-111111111111',
  '22222222-2222-4222-8222-222222222222',
  '33333333-3333-4333-8333-333333333333',
];
const base = (over: Partial<ExpenseForm> = {}): ExpenseForm => ({
  ...emptyForm({ members: ids, me: ids[0] ?? '', currency: 'UAH', today: '2026-03-10' }),
  title: 'Dinner',
  amount: '100',
  ...over,
});
const person = (form: ExpenseForm, index: number, patch: object): ExpenseForm => ({
  ...form,
  people: form.people.map((p, i) => (i === index ? { ...p, ...patch } : p)),
});
const data = (form: ExpenseForm) => {
  const result = toExpenseData(form, null);
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
};
const errors = (form: ExpenseForm) => {
  const result = toExpenseData(form, null);
  return result.ok ? {} : result.error;
};

describe('expense form', () => {
  it('splits ₴100 among three equally, to the kopeck', () => {
    const value = data(base());
    expect([...shares(value, value.money.amountMinor).values()]).toEqual([3334, 3333, 3333]);
    expect([...preview(base()).values()]).toEqual([3334, 3333, 3333]);
    expect(value.payers).toEqual([{ userId: ids[0], amountMinor: 10_000 }]);
  });

  it('supports shares, exact amounts, a subset and several payers', () => {
    let form = base({ splitMode: 'shares' });
    form = person(person(form, 0, { weight: '2' }), 2, { included: false });
    expect(data(form).split).toEqual({
      mode: 'shares',
      participants: [
        { userId: ids[0], weight: 2 },
        { userId: ids[1], weight: 1 },
      ],
    });
    let exact = base({ splitMode: 'exact' });
    exact = person(person(person(exact, 0, { exact: '60.50' }), 1, { exact: '39,50' }), 2, {
      included: false,
    });
    expect(data(exact).split).toMatchObject({
      participants: [{ amountMinor: 6050 }, { amountMinor: 3950 }],
    });
    let two = person(base(), 0, { paidAmount: '70' });
    two = person(two, 1, { paid: true, paidAmount: '30' });
    expect(data(two).payers.map((p) => p.amountMinor)).toEqual([7000, 3000]);
  });

  it.each([
    [base({ amount: '' }), 'amount'],
    [base({ amount: '1.005' }), 'amount'],
    [base({ amount: '-5' }), 'amount'],
    [base({ amount: '1e3' }), 'amount'],
    [base({ title: '   ' }), 'title'],
    [base({ date: '10.03.2026' }), 'date'],
    [base({ date: '0000-01-01' }), 'date'],
    [base({ date: '2100-01-01' }), 'date'],
    [person(base(), 0, { paid: false }), 'payers'],
    [person(base({ splitMode: 'exact' }), 0, { exact: '1' }), 'split'],
    [
      base({ splitMode: 'shares', people: base().people.map((p) => ({ ...p, weight: '0' })) }),
      'split',
    ],
    [person(base({ splitMode: 'shares' }), 0, { weight: '1.5' }), 'split'],
  ])('refuses invalid input (%#)', (form, field) => {
    expect(errors(form)).toHaveProperty(field);
  });

  it('round-trips an existing expense unchanged', () => {
    for (const form of [base(), base({ currency: 'JPY', amount: '500' })]) {
      const value = data(form);
      expect(data(formFromData(value, ids))).toEqual(value);
    }
  });
});

// Deterministic demo data: 5 users, 3 groups, 100 expenses in three currencies.
import { uuidv5 } from '@kitty/shared/ids';
import type { Currency } from '@kitty/shared/money/currency';
import { split } from '@kitty/shared/money/split';
import { expenseDataSchema, type ExpenseData } from '@kitty/shared/schemas/expense';

const NAMESPACE = 'b3b1d6f0-4c64-4e61-9f8e-3a1f6a0c2d55';
export const seedId = (name: string): string => uuidv5(NAMESPACE, name);

export const SEED_PASSWORD = 'Kitty-demo-2026!';
export const SEED_USERS = ['Anya', 'Ben', 'Chen', 'Dana', 'Eli'].map((displayName) => ({
  id: seedId(`user:${displayName}`),
  email: `${displayName.toLowerCase()}@kitty.dev`,
  displayName,
}));

const userAt = (index: number) => {
  const user = SEED_USERS[index % SEED_USERS.length];
  if (!user) throw new Error('no seed user');
  return user;
};

export const SEED_GROUPS = (
  [
    { key: 'trip', name: 'Carpathians trip', base: 'UAH', members: [0, 1, 2, 3, 4], expenses: 50 },
    { key: 'flat', name: 'Flat on Franka', base: 'EUR', members: [0, 1, 2], expenses: 30 },
    { key: 'city', name: 'Weekend in Lisbon', base: 'USD', members: [1, 3, 4, 0], expenses: 20 },
  ] as const
).map((group) => ({
  id: seedId(`group:${group.key}`),
  key: group.key,
  name: group.name,
  base: group.base as Currency,
  members: group.members.map(userAt),
  expenses: group.expenses,
}));

export type SeedGroup = (typeof SEED_GROUPS)[number];

const TITLES = [
  ['Dinner', 'food'],
  ['Groceries', 'groceries'],
  ['Taxi', 'transport'],
  ['Hostel', 'lodging'],
  ['Museum tickets', 'entertainment'],
  ['Electricity', 'utilities'],
  ['Souvenirs', 'shopping'],
  ['Coffee', 'food'],
] as const;
const FOREIGN = ['UAH', 'USD', 'EUR'] as const;

export const seedExpense = (
  group: SeedGroup,
  index: number,
  today: Date,
): { id: string; authorId: string; data: ExpenseData } => {
  const [title, category] = TITLES[index % TITLES.length] ?? TITLES[0];
  const members = group.members;
  const author = members[index % members.length] ?? userAt(0);
  // Roughly one in three is in a currency other than the group base.
  const currency = index % 3 === 0 ? (FOREIGN[(index / 3) % FOREIGN.length] ?? 'UAH') : group.base;
  const amountMinor = 1_000 + ((index * 7_919) % 90_000);
  const subset = index % 5 === 0 ? members.slice(0, 2) : members;
  const mode = (['equal', 'equal', 'shares', 'exact'] as const)[index % 4] ?? 'equal';

  const weighted = subset.map((m, i) => ({ id: m.id, weight: 1 + (i % 3) }));
  const splitValue =
    mode === 'equal'
      ? { mode, participants: subset.map((m) => ({ userId: m.id })) }
      : mode === 'shares'
        ? { mode, participants: weighted.map((w) => ({ userId: w.id, weight: w.weight })) }
        : {
            mode,
            participants: [...split(amountMinor, weighted)].map(([userId, value]) => ({
              userId,
              amountMinor: value,
            })),
          };
  const second = members[(index + 1) % members.length] ?? author;
  const payers =
    index % 9 === 0 && second.id !== author.id
      ? [
          ...split(
            amountMinor,
            [author, second].map((m) => ({ id: m.id, weight: 1 })),
          ),
        ].map(([userId, value]) => ({ userId, amountMinor: value }))
      : [{ userId: author.id, amountMinor }];

  const date = new Date(today.getTime() - (index % 60) * 86_400_000).toISOString().slice(0, 10);
  return {
    id: seedId(`expense:${group.key}:${index}`),
    authorId: author.id,
    data: expenseDataSchema.parse({
      title: `${title}`,
      category,
      date,
      money: { amountMinor, currency },
      payers,
      split: splitValue,
      receiptId: null,
      note: '',
    }),
  };
};

export const RECEIPT_NAMESPACE = '6f1d3b52-9a7e-4c31-8a0d-2b9c4e5f6a70';
/** A plain 16x16 JPEG standing in for a receipt photo. */
export const SEED_JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAAQABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD1aiiisyj/2Q==',
  'base64',
);

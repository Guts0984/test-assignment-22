// A pull applies thousands of server records at once. The batch must leave exactly the tables
// that applying the same records one by one leaves, in a constant number of statements.
import { afterEach, describe, expect, it } from 'vitest';
import type { ExpenseData } from '../src/schemas/expense';
import type { ExpenseRecord, HistoryRecord, MutationResult, Snapshot } from '../src/sync/protocol';
import { addExpense, deleteExpense, editExpense } from '../src/sync/local/commands';
import { applySnapshot, settleResults } from '../src/sync/local/apply';
import { migrate } from '../src/sync/local/migrations';
import type { Deps, Sql } from '../src/sync/local/port';
import { setUser } from '../src/sync/local/queries';
import { createNodeSqlite, type NodeSqlite } from '../testing/node-sqlite';
import { uid } from './arbitraries';

const me = uid(1);
const friend = uid(2);
const third = uid(3);
const groupId = uid(50);
const otherGroup = uid(51);
const AT = '2026-03-10T10:00:00.000Z';
const nothing: Snapshot = { groups: [], expenses: [], settlements: [], history: [] };

const data = (title: string, amountMinor: number, currency = 'UAH'): ExpenseData => ({
  title,
  category: 'food',
  date: '2026-03-10',
  money: { amountMinor, currency: currency as ExpenseData['money']['currency'] },
  payers: [{ userId: me, amountMinor }],
  split: { mode: 'equal', participants: [{ userId: me }, { userId: friend }, { userId: third }] },
  receiptId: null,
  note: '',
});

const record = (
  n: number,
  version: number,
  body: ExpenseData,
  extra: Partial<ExpenseRecord> = {},
): ExpenseRecord => ({
  id: uid(n),
  groupId,
  data: body,
  createdBy: friend,
  createdAt: AT,
  version,
  fieldVersions: {},
  fx: {
    status: 'not_needed',
    rateE9: null,
    rateDate: null,
    baseAmountMinor: body.money.amountMinor,
  },
  deletedAt: null,
  ...extra,
});

const history = (n: number, entity: number): HistoryRecord => ({
  id: String(n),
  groupId,
  entityId: uid(entity),
  entityType: 'expense',
  action: 'updated',
  actorId: friend,
  at: AT,
  version: n,
  changes: [{ field: 'title', old: 'a', new: 'b' }],
});

const group: Snapshot['groups'][number] = {
  id: groupId,
  name: 'Trip',
  baseCurrency: 'UAH',
  ownerId: me,
  version: 0,
  members: [me, friend, third].map((userId) => ({
    userId,
    displayName: userId.slice(-2),
    role: userId === me ? 'owner' : 'member',
    active: true,
  })),
};

const opened: NodeSqlite[] = [];
afterEach(() => opened.splice(0).forEach((db) => db.close()));

/** A device that already holds five server expenses and has three local changes queued. */
const device = async (): Promise<NodeSqlite> => {
  const db = createNodeSqlite();
  opened.push(db);
  await migrate(db);
  await setUser(db, me);
  let counter = 900;
  const deps: Deps = { db, now: () => new Date(AT), newId: () => uid((counter += 1)) };
  await db.transaction((tx) => applySnapshot(tx, { ...nothing, groups: [group] }));
  for (let n = 101; n <= 105; n += 1) {
    const one = { ...nothing, expenses: [record(n, n - 100, data(`Server ${n}`, n * 100))] };
    await db.transaction((tx) => applySnapshot(tx, one));
  }
  await editExpense(deps, uid(102), data('Mine', 7_000));
  await deleteExpense(deps, uid(103));
  await addExpense(deps, groupId, data('Offline', 999));
  await db.transaction((tx) =>
    applySnapshot(tx, { ...nothing, groups: [{ ...group, id: otherGroup }] }),
  );
  await addExpense(deps, otherGroup, data('Elsewhere', 500));
  await addExpense(deps, otherGroup, data('Elsewhere too', 600));
  return db;
};

const pulled: Snapshot = {
  ...nothing,
  expenses: [
    record(101, 10, data('Server 101', 4_500)),
    record(102, 11, data('Theirs', 7_100)),
    record(103, 12, data('Server 103', 10_300), { deletedAt: AT }),
    record(104, 13, data('Foreign', 1_000, 'USD'), {
      fx: { status: 'pending', rateE9: null, rateDate: null, baseAmountMinor: null },
    }),
    record(106, 14, data('New', 301)),
    // The same expense twice in one response: the later state wins.
    record(107, 15, data('Twice', 200)),
    record(107, 16, data('Twice', 205)),
  ],
  history: [history(1, 101), history(2, 106), history(2, 106)],
};

const tables = async (db: Sql) => ({
  expenses: await db.query('SELECT * FROM expenses ORDER BY id'),
  ledger: await db.query('SELECT * FROM ledger ORDER BY source_id, user_id'),
  balances: await db.query('SELECT * FROM balances ORDER BY group_id, user_id'),
  history: await db.query('SELECT * FROM history ORDER BY id'),
  conflicts: await db.query('SELECT * FROM conflicts ORDER BY entity_id, field'),
  outbox: await db.query('SELECT * FROM outbox ORDER BY seq'),
  notices: await db.query('SELECT * FROM notices ORDER BY id'),
  groups: await db.query('SELECT * FROM groups ORDER BY id'),
});

/** Answers for every queued change: a conflict, an applied one, two rejections, a revocation. */
const answers = async (db: Sql): Promise<MutationResult[]> => {
  const queued = (await db.query('SELECT id, entity_id FROM outbox ORDER BY seq')).map((r) =>
    String(r.id),
  );
  const [edit = '', del = '', add = '', elsewhere = '', elsewhereToo = ''] = queued;
  const conflict: MutationResult = {
    id: edit,
    status: 'conflict',
    replayed: false,
    conflicts: [{ field: 'title', mine: 'Mine', theirs: 'Theirs', version: 11 }],
  };
  return [
    conflict,
    { id: del, status: 'applied', replayed: false },
    { id: add, status: 'rejected', replayed: false, code: 'VALIDATION_FAILED' },
    { id: elsewhere, status: 'rejected', replayed: false, code: 'GROUP_ACCESS_REVOKED' },
    { id: elsewhereToo, status: 'rejected', replayed: false, code: 'VALIDATION_FAILED' },
    { id: uid(9_999), status: 'applied', replayed: false },
    { ...conflict, replayed: true },
  ];
};

const counting = (db: Sql) => {
  let statements = 0;
  const sql: Sql = {
    query: (text, params) => ((statements += 1), db.query(text, params)),
    run: (text, params) => ((statements += 1), db.run(text, params)),
  };
  return { sql, count: () => statements };
};

describe('applying a pull', () => {
  it('leaves the same tables as applying its records one by one', async () => {
    const batched = await device();
    await batched.transaction((tx) => applySnapshot(tx, pulled));

    const single = await device();
    for (const expense of pulled.expenses) {
      await single.transaction((tx) => applySnapshot(tx, { ...nothing, expenses: [expense] }));
    }
    for (const entry of pulled.history) {
      await single.transaction((tx) => applySnapshot(tx, { ...nothing, history: [entry] }));
    }

    const expected = await tables(single);
    expect(await tables(batched)).toEqual(expected);
    // The cases above really happened: a pending edit kept, a delete, a rate-pending row.
    expect(expected.expenses.find((e) => e.id === uid(102))?.title).toBe('Mine');
    expect(expected.expenses.find((e) => e.id === uid(103))?.deleted).toBe(1);
    expect(expected.ledger.some((l) => l.source_id === uid(104))).toBe(false);
    expect(expected.ledger.filter((l) => l.source_id === uid(107)).length).toBe(3);
  });

  it('settles push answers the same as one by one', async () => {
    const batched = await device();
    const results = await answers(batched);
    await batched.transaction((tx) => settleResults(tx, results, AT));

    const single = await device();
    for (const result of await answers(single)) {
      await single.transaction((tx) => settleResults(tx, [result], AT));
    }

    const expected = await tables(single);
    expect(await tables(batched)).toEqual(expected);
    expect(expected.outbox).toEqual([]);
    expect(expected.conflicts.length).toBe(1);
    expect(expected.notices.map((n) => n.code)).toEqual([
      'VALIDATION_FAILED',
      'GROUP_ACCESS_REVOKED',
    ]);
    expect(expected.groups.map((g) => g.id)).toEqual([groupId]);
  });

  it('uses as many statements for 1 000 expenses as for one', async () => {
    const counts: number[] = [];
    for (const size of [1, 1_000]) {
      const db = await device();
      const expenses = Array.from({ length: size }, (_, i) =>
        record(2_000 + i, 100 + i, data(`Bulk ${i}`, 100 + i)),
      );
      const entries = expenses.map((e, i) => ({ ...history(100 + i, 2_000 + i), entityId: e.id }));
      const { sql, count } = counting(db);
      await db.transaction(() => applySnapshot(sql, { ...nothing, expenses, history: entries }));
      counts.push(count());
    }
    expect(counts[1]).toBe(counts[0]);
  });
});

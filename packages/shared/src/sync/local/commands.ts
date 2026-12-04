// Local writes. Each one stores the change and its outbox row in a single transaction.
import type { Currency } from '../../money/currency';
import { canonical } from '../../canonical';
import {
  EXPENSE_FIELDS,
  expenseDataSchema,
  type ExpenseData,
  type ExpenseField,
} from '../../schemas/expense';
import { expenseRecordSchema, mutationSchema, type Mutation } from '../protocol';
import { suggestedSettlementId } from '../settlement-id';
import { materializeExpense, materializeSettlement } from './materialize';
import { int, nullable, text, type Deps, type Sql } from './port';

const enqueue = async (tx: Sql, entityId: string, mutation: Mutation): Promise<void> => {
  // Validate before persisting: an invalid mutation must never enter the queue.
  const valid = mutationSchema.parse(mutation);
  await tx.run('INSERT INTO outbox (id, group_id, entity_id, mutation_json) VALUES (?, ?, ?, ?)', [
    valid.id,
    valid.groupId,
    entityId,
    JSON.stringify(valid),
  ]);
};

export const createGroup = (
  { db, newId }: Deps,
  input: { name: string; baseCurrency: Currency; userId: string; displayName: string },
): Promise<string> =>
  db.transaction(async (tx) => {
    const groupId = newId();
    await tx.run(
      'INSERT INTO groups (id, name, base_currency, owner_id, version) VALUES (?, ?, ?, ?, 0)',
      [groupId, input.name.trim(), input.baseCurrency, input.userId],
    );
    await tx.run(
      "INSERT INTO members (group_id, user_id, display_name, role, active) VALUES (?, ?, ?, 'owner', 1)",
      [groupId, input.userId, input.displayName],
    );
    const { name, baseCurrency } = input;
    await enqueue(tx, groupId, { id: newId(), groupId, type: 'group.create', name, baseCurrency });
    return groupId;
  });

export const addExpense = (
  { db, newId, now }: Deps,
  groupId: string,
  data: ExpenseData,
): Promise<string> =>
  db.transaction(async (tx) => {
    const expenseId = newId();
    await tx.run('INSERT INTO expenses (id, group_id, created_at) VALUES (?, ?, ?)', [
      expenseId,
      groupId,
      now().toISOString(),
    ]);
    await enqueue(tx, expenseId, {
      id: newId(),
      groupId,
      type: 'expense.create',
      expenseId,
      data: expenseDataSchema.parse(data),
    });
    await materializeExpense(tx, groupId, expenseId);
    return expenseId;
  });

const readExpense = async (tx: Sql, id: string) => {
  const row = (
    await tx.query('SELECT group_id, server_json, data_json, deleted FROM expenses WHERE id = ?', [
      id,
    ])
  )[0];
  if (!row || int(row, 'deleted') === 1) return undefined;
  const json = nullable(row, 'server_json');
  return {
    groupId: text(row, 'group_id'),
    data: expenseDataSchema.parse(JSON.parse(text(row, 'data_json'))),
    server: json ? expenseRecordSchema.parse(JSON.parse(json)) : undefined,
  };
};

const queueUpdate = async (
  tx: Sql,
  newId: () => string,
  expense: { groupId: string; expenseId: string },
  changes: Partial<ExpenseData>,
  base: Partial<Record<ExpenseField, number>>,
): Promise<void> => {
  await enqueue(tx, expense.expenseId, {
    id: newId(),
    groupId: expense.groupId,
    type: 'expense.update',
    expenseId: expense.expenseId,
    changes,
    base,
  });
  await materializeExpense(tx, expense.groupId, expense.expenseId);
};

/** Queues only the fields that differ from what the person saw. */
export const editExpense = (
  { db, newId }: Deps,
  expenseId: string,
  next: ExpenseData,
): Promise<'saved' | 'unchanged' | 'deleted'> =>
  db.transaction(async (tx) => {
    const found = await readExpense(tx, expenseId);
    if (!found) return 'deleted';
    const data = expenseDataSchema.parse(next);
    const fields = EXPENSE_FIELDS.filter((f) => canonical(data[f]) !== canonical(found.data[f]));
    if (fields.length === 0) return 'unchanged';
    await queueUpdate(
      tx,
      newId,
      { groupId: found.groupId, expenseId },
      Object.fromEntries(fields.map((f) => [f, data[f]])),
      Object.fromEntries(fields.map((f) => [f, found.server?.fieldVersions[f] ?? 0])),
    );
    return 'saved';
  });

export const deleteExpense = ({ db, newId }: Deps, expenseId: string): Promise<void> =>
  db.transaction(async (tx) => {
    const found = await readExpense(tx, expenseId);
    if (!found) return;
    const { groupId } = found;
    await tx.run('DELETE FROM conflicts WHERE entity_id = ?', [expenseId]);
    await enqueue(tx, expenseId, { id: newId(), groupId, type: 'expense.delete', expenseId });
    await materializeExpense(tx, groupId, expenseId);
  });

/** "mine" re-sends my values on top of the server version that was shown; "theirs" drops them. */
export const resolveConflict = (
  { db, newId }: Deps,
  expenseId: string,
  choice: 'mine' | 'theirs',
): Promise<void> =>
  db.transaction(async (tx) => {
    const rows = await tx.query('SELECT * FROM conflicts WHERE entity_id = ?', [expenseId]);
    const found = await readExpense(tx, expenseId);
    await tx.run('DELETE FROM conflicts WHERE entity_id = ?', [expenseId]);
    if (!found || choice === 'theirs' || rows.length === 0) return;
    await queueUpdate(
      tx,
      newId,
      { groupId: found.groupId, expenseId },
      Object.fromEntries(rows.map((r) => [text(r, 'field'), JSON.parse(text(r, 'mine_json'))])),
      Object.fromEntries(rows.map((r) => [text(r, 'field'), int(r, 'server_version')])),
    );
  });

/** Records the id derived from the suggested transfer, so a double tap is one payment. */
export const settleSuggested = (
  { db, newId, now }: Deps,
  userId: string,
  transfer: { groupId: string; from: string; to: string; amountMinor: number; priorCount: number },
): Promise<string> =>
  db.transaction(async (tx) => {
    const settlementId = suggestedSettlementId(transfer);
    const existing = await tx.query('SELECT id FROM settlements WHERE id = ?', [settlementId]);
    if (existing.length > 0) return settlementId;
    const { groupId, from, to, amountMinor } = transfer;
    await tx.run(
      `INSERT INTO settlements (id, group_id, from_user, to_user, amount_minor, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [settlementId, groupId, from, to, amountMinor, userId, now().toISOString()],
    );
    await enqueue(tx, settlementId, {
      id: newId(),
      groupId,
      type: 'settlement.create',
      settlementId,
      from,
      to,
      amountMinor,
    });
    await materializeSettlement(tx, groupId, settlementId);
    return settlementId;
  });

export const priorSettlements = async (
  db: Sql,
  groupId: string,
  from: string,
  to: string,
): Promise<number> =>
  int(
    (
      await db.query(
        'SELECT count(*) AS n FROM settlements WHERE group_id = ? AND from_user = ? AND to_user = ?',
        [groupId, from, to],
      )
    )[0],
    'n',
  );

/** `priorSettlements` for every pair of the group at once, keyed `from>to`. */
export const settlementCounts = async (db: Sql, groupId: string): Promise<Map<string, number>> =>
  new Map(
    (
      await db.query(
        `SELECT from_user, to_user, count(*) AS n FROM settlements WHERE group_id = ?
          GROUP BY from_user, to_user`,
        [groupId],
      )
    ).map((r) => [`${text(r, 'from_user')}>${text(r, 'to_user')}`, int(r, 'n')]),
  );

export const deleteSettlement = ({ db, newId }: Deps, settlementId: string): Promise<void> =>
  db.transaction(async (tx) => {
    const row = (
      await tx.query('SELECT group_id, deleted FROM settlements WHERE id = ?', [settlementId])
    )[0];
    if (!row || int(row, 'deleted') === 1) return;
    const groupId = text(row, 'group_id');
    await enqueue(tx, settlementId, {
      id: newId(),
      groupId,
      type: 'settlement.delete',
      settlementId,
    });
    await materializeSettlement(tx, groupId, settlementId);
  });

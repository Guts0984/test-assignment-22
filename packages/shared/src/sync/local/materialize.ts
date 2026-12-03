// The visible row of an entity = last server state + this device's pending changes on top.
import { expenseEffect, settlementEffect } from '../../money/effect';
import type { Currency } from '../../money/currency';
import type { ExpenseData } from '../../schemas/expense';
import { nextFx } from '../fx-state';
import {
  expenseRecordSchema,
  mutationSchema,
  settlementRecordSchema,
  type Fx,
  type Mutation,
} from '../protocol';
import { writeEffect } from './ledger';
import { int, nullable, text, type Row, type Sql } from './port';

type Visible = {
  data: ExpenseData;
  fx: Fx;
  deleted: boolean;
  createdBy: string;
  createdAt: string;
};

export const pendingMutations = async (tx: Sql, entityId: string): Promise<Mutation[]> => {
  const rows = await tx.query('SELECT mutation_json FROM outbox WHERE entity_id = ? ORDER BY seq', [
    entityId,
  ]);
  return rows.map((r) => mutationSchema.parse(JSON.parse(text(r, 'mutation_json'))));
};

const baseCurrency = async (tx: Sql, groupId: string): Promise<Currency> => {
  const rows = await tx.query('SELECT base_currency FROM groups WHERE id = ?', [groupId]);
  return text(rows[0], 'base_currency') as Currency;
};

const currentUser = async (tx: Sql): Promise<string> =>
  text((await tx.query("SELECT value FROM meta WHERE key = 'user_id'"))[0], 'value');

const overlay = (
  base: Currency,
  start: Visible | undefined,
  mutations: readonly Mutation[],
  author: { userId: string; createdAt: string },
): Visible | undefined =>
  mutations.reduce<Visible | undefined>((state, mutation) => {
    if (mutation.type === 'expense.create') {
      return (
        state ?? {
          data: mutation.data,
          fx: nextFx(base, mutation.data),
          deleted: false,
          createdBy: author.userId,
          createdAt: author.createdAt,
        }
      );
    }
    if (!state || state.deleted) return state;
    if (mutation.type === 'expense.delete') return { ...state, deleted: true };
    if (mutation.type !== 'expense.update') return state;
    const data = { ...state.data, ...mutation.changes } as ExpenseData;
    return { ...state, data, fx: nextFx(base, data, state) };
  }, start);

const effectOf = (visible: Visible | undefined) =>
  visible && !visible.deleted && visible.fx.baseAmountMinor !== null
    ? expenseEffect(visible.data, visible.fx.baseAmountMinor)
    : undefined;

export const materializeExpense = async (tx: Sql, groupId: string, id: string): Promise<void> => {
  const row: Row | undefined = (
    await tx.query('SELECT server_json, created_at FROM expenses WHERE id = ?', [id])
  )[0];
  const json = nullable(row, 'server_json');
  const server = json ? expenseRecordSchema.parse(JSON.parse(json)) : undefined;
  const mutations = await pendingMutations(tx, id);
  const visible = overlay(
    await baseCurrency(tx, groupId),
    server && {
      data: server.data,
      fx: server.fx,
      deleted: server.deletedAt !== null,
      createdBy: server.createdBy,
      createdAt: server.createdAt,
    },
    mutations,
    { userId: await currentUser(tx), createdAt: text(row, 'created_at') },
  );
  await writeEffect(tx, groupId, id, effectOf(visible));
  if (!visible) {
    await tx.run('DELETE FROM expenses WHERE id = ?', [id]);
    return;
  }
  const { data } = visible;
  await tx.run(
    `UPDATE expenses SET data_json = ?, fx_json = ?, title = ?, category = ?, date = ?,
       amount_minor = ?, currency = ?, created_by = ?, created_at = ?, deleted = ?, pending = ?
     WHERE id = ?`,
    [
      JSON.stringify(data),
      JSON.stringify(visible.fx),
      data.title,
      data.category,
      data.date,
      data.money.amountMinor,
      data.money.currency,
      visible.createdBy,
      visible.createdAt,
      visible.deleted ? 1 : 0,
      mutations.length > 0 ? 1 : 0,
      id,
    ],
  );
};

export const materializeSettlement = async (
  tx: Sql,
  groupId: string,
  id: string,
): Promise<void> => {
  const row = (
    await tx.query(
      `SELECT server_json, from_user, to_user, amount_minor FROM settlements WHERE id = ?`,
      [id],
    )
  )[0];
  if (!row) return;
  const json = nullable(row, 'server_json');
  const server = json ? settlementRecordSchema.parse(JSON.parse(json)) : undefined;
  const mutations = await pendingMutations(tx, id);
  if (!server && mutations.length === 0) {
    await writeEffect(tx, groupId, id, undefined);
    await tx.run('DELETE FROM settlements WHERE id = ?', [id]);
    return;
  }
  const from = server?.from ?? text(row, 'from_user');
  const to = server?.to ?? text(row, 'to_user');
  const amount = server?.amountMinor ?? int(row, 'amount_minor');
  const deleted =
    Boolean(server?.deletedAt) || mutations.some((m) => m.type === 'settlement.delete');
  await writeEffect(tx, groupId, id, deleted ? undefined : settlementEffect(from, to, amount));
  await tx.run(
    `UPDATE settlements SET from_user = ?, to_user = ?, amount_minor = ?, deleted = ?, pending = ?
     WHERE id = ?`,
    [from, to, amount, deleted ? 1 : 0, mutations.length > 0 ? 1 : 0, id],
  );
};

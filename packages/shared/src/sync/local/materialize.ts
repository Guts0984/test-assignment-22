// The visible row of an entity = last server state + this device's pending changes on top.
import { expenseEffect, settlementEffect } from '../../money/effect';
import type { Currency } from '../../money/currency';
import type { ExpenseData } from '../../schemas/expense';
import { nextFx } from '../fx-state';
import {
  expenseRecordSchema,
  mutationSchema,
  settlementRecordSchema,
  type ExpenseRecord,
  type Fx,
  type Mutation,
} from '../protocol';
import { IDS, writeEffect, writeEffects } from './ledger';
import { int, nullable, text, type Sql } from './port';

type Visible = {
  data: ExpenseData;
  fx: Fx;
  deleted: boolean;
  createdBy: string;
  createdAt: string;
};

export const pendingMutations = async (tx: Sql, entityId: string): Promise<Mutation[]> =>
  (await pendingByEntity(tx, [entityId])).get(entityId) ?? [];

/** This device's queued changes for many entities, oldest first, in one statement. */
const pendingByEntity = async (
  tx: Sql,
  entityIds: readonly string[],
): Promise<Map<string, Mutation[]>> => {
  const rows = await tx.query(
    `SELECT entity_id, mutation_json FROM outbox WHERE entity_id IN (${IDS}) ORDER BY seq`,
    [JSON.stringify(entityIds)],
  );
  const out = new Map<string, Mutation[]>();
  for (const r of rows) {
    const id = text(r, 'entity_id');
    out.set(id, [
      ...(out.get(id) ?? []),
      mutationSchema.parse(JSON.parse(text(r, 'mutation_json'))),
    ]);
  }
  return out;
};

const baseCurrencies = async (
  tx: Sql,
  groupIds: readonly string[],
): Promise<Map<string, Currency>> => {
  const rows = await tx.query(`SELECT id, base_currency FROM groups WHERE id IN (${IDS})`, [
    JSON.stringify(groupIds),
  ]);
  return new Map(rows.map((r) => [text(r, 'id'), text(r, 'base_currency') as Currency]));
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

export type EntityRef = { readonly groupId: string; readonly id: string };

/**
 * Recomputes the visible rows and balance effects of many expenses. The statement count is the
 * same for one expense or for the 5 000 of a first sync.
 */
export const materializeExpenses = async (
  tx: Sql,
  refs: readonly EntityRef[],
  /** Server records just written and already validated: not read back and parsed again. */
  known: ReadonlyMap<string, ExpenseRecord> = new Map(),
): Promise<void> => {
  if (refs.length === 0) return;
  const ids = [...new Set(refs.map((r) => r.id))];
  const groupOf = new Map(refs.map((r) => [r.id, r.groupId]));
  const rows = await tx.query(
    `SELECT id, server_json, created_at FROM expenses WHERE id IN (${IDS})`,
    [JSON.stringify(ids.filter((id) => !known.has(id)))],
  );
  const stored = new Map(rows.map((r) => [text(r, 'id'), r]));
  const pending = await pendingByEntity(tx, ids);
  const bases = await baseCurrencies(tx, [...new Set(groupOf.values())]);
  const userId = await currentUser(tx);
  const visibleRows: unknown[] = [];
  const gone: string[] = [];
  const effects = ids.map((id) => {
    const groupId = groupOf.get(id) ?? '';
    const row = stored.get(id);
    const json = nullable(row, 'server_json');
    const server =
      known.get(id) ?? (json ? expenseRecordSchema.parse(JSON.parse(json)) : undefined);
    const mutations = pending.get(id) ?? [];
    const visible = overlay(
      bases.get(groupId) ?? ('' as Currency),
      server && {
        data: server.data,
        fx: server.fx,
        deleted: server.deletedAt !== null,
        createdBy: server.createdBy,
        createdAt: server.createdAt,
      },
      mutations,
      { userId, createdAt: text(row, 'created_at') },
    );
    if (!visible) gone.push(id);
    else {
      const { data } = visible;
      visibleRows.push([
        id,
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
      ]);
    }
    return { groupId, sourceId: id, next: effectOf(visible) };
  });
  await writeEffects(tx, effects);
  if (gone.length > 0) {
    await tx.run(`DELETE FROM expenses WHERE id IN (${IDS})`, [JSON.stringify(gone)]);
  }
  if (visibleRows.length > 0) {
    await tx.run(
      `UPDATE expenses SET data_json = v.data_json, fx_json = v.fx_json, title = v.title,
         category = v.category, date = v.date, amount_minor = v.amount_minor,
         currency = v.currency, created_by = v.created_by, created_at = v.created_at,
         deleted = v.deleted, pending = v.pending
       FROM (SELECT json_extract(value, '$[0]') AS id, json_extract(value, '$[1]') AS data_json,
                    json_extract(value, '$[2]') AS fx_json, json_extract(value, '$[3]') AS title,
                    json_extract(value, '$[4]') AS category, json_extract(value, '$[5]') AS date,
                    json_extract(value, '$[6]') AS amount_minor,
                    json_extract(value, '$[7]') AS currency,
                    json_extract(value, '$[8]') AS created_by,
                    json_extract(value, '$[9]') AS created_at,
                    json_extract(value, '$[10]') AS deleted,
                    json_extract(value, '$[11]') AS pending
               FROM json_each(?)) AS v
       WHERE expenses.id = v.id`,
      [JSON.stringify(visibleRows)],
    );
  }
};

export const materializeExpense = (tx: Sql, groupId: string, id: string): Promise<void> =>
  materializeExpenses(tx, [{ groupId, id }]);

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

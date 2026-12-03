// Applies server state (pull, or the snapshot returned by a push) and server decisions.
import type { MutationResult, Snapshot } from '../protocol';
import { IDS } from './ledger';
import { materializeExpense, materializeExpenses, materializeSettlement } from './materialize';
import { DATA_TABLES } from './migrations';
import { int, text, type Sql } from './port';

export const applySnapshot = async (tx: Sql, snapshot: Snapshot): Promise<void> => {
  for (const group of snapshot.groups) {
    // The cursor (version) only moves on pull, so a push snapshot never skips changes.
    await tx.run(
      `INSERT INTO groups (id, name, base_currency, owner_id, version) VALUES (?, ?, ?, ?, 0)
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, owner_id = excluded.owner_id`,
      [group.id, group.name, group.baseCurrency, group.ownerId],
    );
    await tx.run('DELETE FROM members WHERE group_id = ?', [group.id]);
    for (const m of group.members) {
      await tx.run(
        'INSERT INTO members (group_id, user_id, display_name, role, active) VALUES (?, ?, ?, ?, ?)',
        [group.id, m.userId, m.displayName, m.role, m.active ? 1 : 0],
      );
    }
  }
  if (snapshot.expenses.length > 0) {
    await tx.run(
      `INSERT INTO expenses (id, group_id, server_json, created_at)
       SELECT json_extract(value, '$.id'), json_extract(value, '$.groupId'), value,
              json_extract(value, '$.createdAt')
         FROM json_each(?) WHERE true
       ON CONFLICT (id) DO UPDATE SET server_json = excluded.server_json`,
      [JSON.stringify(snapshot.expenses)],
    );
    const deleted = snapshot.expenses.filter((e) => e.deletedAt !== null).map((e) => e.id);
    if (deleted.length > 0) {
      await tx.run(`DELETE FROM conflicts WHERE entity_id IN (${IDS})`, [JSON.stringify(deleted)]);
    }
    await materializeExpenses(
      tx,
      snapshot.expenses.map((e) => ({ groupId: e.groupId, id: e.id })),
      new Map(snapshot.expenses.map((e) => [e.id, e])),
    );
  }
  for (const s of snapshot.settlements) {
    await tx.run(
      `INSERT INTO settlements (id, group_id, server_json, from_user, to_user, amount_minor, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET server_json = excluded.server_json,
         created_by = excluded.created_by, created_at = excluded.created_at`,
      [s.id, s.groupId, JSON.stringify(s), s.from, s.to, s.amountMinor, s.createdBy, s.createdAt],
    );
    await materializeSettlement(tx, s.groupId, s.id);
  }
  if (snapshot.history.length > 0) {
    await tx.run(
      `INSERT OR REPLACE INTO history (id, group_id, entity_id, at, json)
       SELECT json_extract(value, '$.id'), json_extract(value, '$.groupId'),
              json_extract(value, '$.entityId'), json_extract(value, '$.at'), value
         FROM json_each(?)`,
      [JSON.stringify(snapshot.history)],
    );
  }
};

/** Removes every trace of a group this user may no longer see, queued changes included. */
export const purgeGroup = async (tx: Sql, groupId: string): Promise<void> => {
  for (const table of DATA_TABLES) {
    const column = table === 'groups' ? 'id' : 'group_id';
    await tx.run(`DELETE FROM ${table} WHERE ${column} = ?`, [groupId]);
  }
};

const addNotice = async (
  tx: Sql,
  entry: { groupId: string; entityId: string; code: string; label: string; at: string },
): Promise<void> =>
  tx.run(
    'INSERT INTO notices (group_id, entity_id, code, label, created_at) VALUES (?, ?, ?, ?, ?)',
    [entry.groupId, entry.entityId, entry.code, entry.label, entry.at],
  );

/** Removes acknowledged outbox rows and records anything the person has to see. */
export const settleResults = async (
  tx: Sql,
  results: readonly MutationResult[],
  at: string,
): Promise<void> => {
  const touched = new Map<string, string>();
  for (const result of results) {
    const row = (
      await tx.query('SELECT group_id, entity_id FROM outbox WHERE id = ?', [result.id])
    )[0];
    if (!row) continue;
    const groupId = text(row, 'group_id');
    const entityId = text(row, 'entity_id');
    await tx.run('DELETE FROM outbox WHERE id = ?', [result.id]);
    touched.set(entityId, groupId);
    if (result.code === 'GROUP_ACCESS_REVOKED') {
      await purgeGroup(tx, groupId);
      await addNotice(tx, { groupId: '', entityId, code: result.code, label: '', at });
      continue;
    }
    for (const c of result.conflicts ?? []) {
      await tx.run(
        `INSERT OR REPLACE INTO conflicts (entity_id, field, group_id, mine_json, theirs_json, server_version)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [entityId, c.field, groupId, JSON.stringify(c.mine), JSON.stringify(c.theirs), c.version],
      );
    }
    if (result.status === 'rejected') {
      const title = (await tx.query('SELECT title FROM expenses WHERE id = ?', [entityId]))[0];
      await addNotice(tx, {
        groupId,
        entityId,
        code: result.code ?? 'INTERNAL',
        label: text(title, 'title'),
        at,
      });
    }
  }
  // A rejected change must disappear from the visible state as well.
  for (const [entityId, groupId] of touched) {
    const isExpense = int(
      (await tx.query('SELECT count(*) AS n FROM expenses WHERE id = ?', [entityId]))[0],
      'n',
    );
    if (isExpense > 0) await materializeExpense(tx, groupId, entityId);
    else await materializeSettlement(tx, groupId, entityId);
  }
};

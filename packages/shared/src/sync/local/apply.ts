// Applies server state (pull, or the snapshot returned by a push) and server decisions.
import type { MutationResult, Snapshot } from '../protocol';
import { IDS } from './ledger';
import { materializeExpenses, materializeSettlement } from './materialize';
import { DATA_TABLES } from './migrations';
import { text, type Sql } from './port';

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

/**
 * Removes acknowledged outbox rows and records anything the person has to see. Same result as
 * handling the results one by one, in a number of statements that does not grow with them.
 */
export const settleResults = async (
  tx: Sql,
  results: readonly MutationResult[],
  at: string,
): Promise<void> => {
  if (results.length === 0) return;
  const rows = await tx.query(`SELECT id, group_id, entity_id FROM outbox WHERE id IN (${IDS})`, [
    JSON.stringify(results.map((r) => r.id)),
  ]);
  const outbox = new Map(rows.map((r) => [text(r, 'id'), r]));
  const rejected = results.filter((r) => r.status === 'rejected').map((r) => r.id);
  const titleRows = await tx.query(
    `SELECT o.id, e.title FROM outbox o JOIN expenses e ON e.id = o.entity_id
      WHERE o.id IN (${IDS})`,
    [JSON.stringify(rejected)],
  );
  const titles = new Map(titleRows.map((r) => [text(r, 'id'), text(r, 'title')]));
  const touched = new Map<string, string>();
  const purged = new Set<string>();
  const answered = new Set<string>();
  const conflicts: unknown[] = [];
  const notices: unknown[] = [];
  for (const result of results) {
    const row = outbox.get(result.id);
    const groupId = text(row, 'group_id');
    // Gone already, or answered twice. Rows of a group revoked in this batch are handled too:
    // the purge below removes whatever they wrote, as one by one would.
    if (!row || answered.has(result.id)) continue;
    const entityId = text(row, 'entity_id');
    answered.add(result.id);
    touched.set(entityId, groupId);
    if (result.code === 'GROUP_ACCESS_REVOKED') {
      purged.add(groupId);
      notices.push(['', entityId, result.code, '', at]);
      continue;
    }
    for (const c of result.conflicts ?? []) {
      conflicts.push([
        entityId,
        c.field,
        groupId,
        JSON.stringify(c.mine),
        JSON.stringify(c.theirs),
        c.version,
      ]);
    }
    if (result.status === 'rejected') {
      notices.push([groupId, entityId, result.code ?? 'INTERNAL', titles.get(result.id) ?? '', at]);
    }
  }
  await tx.run(`DELETE FROM outbox WHERE id IN (${IDS})`, [JSON.stringify([...answered])]);
  if (conflicts.length > 0) {
    await tx.run(
      `INSERT OR REPLACE INTO conflicts (entity_id, field, group_id, mine_json, theirs_json, server_version)
       SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'),
              json_extract(value, '$[3]'), json_extract(value, '$[4]'), json_extract(value, '$[5]')
         FROM json_each(?)`,
      [JSON.stringify(conflicts)],
    );
  }
  if (notices.length > 0) {
    await tx.run(
      `INSERT INTO notices (group_id, entity_id, code, label, created_at)
       SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'),
              json_extract(value, '$[3]'), json_extract(value, '$[4]')
         FROM json_each(?)`,
      [JSON.stringify(notices)],
    );
  }
  // After the inserts, as one by one would: a purge also takes what this batch wrote there.
  for (const groupId of purged) await purgeGroup(tx, groupId);
  // A rejected change must disappear from the visible state as well.
  const expenseRows = await tx.query(`SELECT id FROM expenses WHERE id IN (${IDS})`, [
    JSON.stringify([...touched.keys()]),
  ]);
  const expenses = new Set(expenseRows.map((r) => text(r, 'id')));
  await materializeExpenses(
    tx,
    [...touched].filter(([id]) => expenses.has(id)).map(([id, groupId]) => ({ id, groupId })),
  );
  for (const [id, groupId] of touched) {
    if (!expenses.has(id)) await materializeSettlement(tx, groupId, id);
  }
};

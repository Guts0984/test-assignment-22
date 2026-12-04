import { int, type SqlPort } from './port';

// Numbered and append-only. The phone and the simulated test device run the same SQL.
export const MIGRATIONS: readonly (readonly string[])[] = [
  [
    `CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
    `CREATE TABLE groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, base_currency TEXT NOT NULL,
       owner_id TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 0)`,
    `CREATE TABLE members (group_id TEXT NOT NULL, user_id TEXT NOT NULL, display_name TEXT NOT NULL,
       role TEXT NOT NULL, active INTEGER NOT NULL, PRIMARY KEY (group_id, user_id))`,
    `CREATE TABLE expenses (id TEXT PRIMARY KEY, group_id TEXT NOT NULL, server_json TEXT,
       data_json TEXT, fx_json TEXT, title TEXT, category TEXT, date TEXT, amount_minor INTEGER,
       currency TEXT, created_by TEXT, created_at TEXT, deleted INTEGER NOT NULL DEFAULT 0,
       pending INTEGER NOT NULL DEFAULT 0)`,
    `CREATE TABLE settlements (id TEXT PRIMARY KEY, group_id TEXT NOT NULL, server_json TEXT,
       from_user TEXT, to_user TEXT, amount_minor INTEGER, created_by TEXT, created_at TEXT,
       deleted INTEGER NOT NULL DEFAULT 0, pending INTEGER NOT NULL DEFAULT 0)`,
    `CREATE TABLE ledger (source_id TEXT NOT NULL, group_id TEXT NOT NULL, user_id TEXT NOT NULL,
       net_minor INTEGER NOT NULL, PRIMARY KEY (source_id, user_id))`,
    `CREATE TABLE balances (group_id TEXT NOT NULL, user_id TEXT NOT NULL,
       net_minor INTEGER NOT NULL, PRIMARY KEY (group_id, user_id))`,
    `CREATE TABLE history (id TEXT PRIMARY KEY, group_id TEXT NOT NULL, entity_id TEXT NOT NULL,
       at TEXT NOT NULL, json TEXT NOT NULL)`,
    `CREATE TABLE outbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
       group_id TEXT NOT NULL, entity_id TEXT NOT NULL, mutation_json TEXT NOT NULL,
       attempts INTEGER NOT NULL DEFAULT 0)`,
    `CREATE TABLE conflicts (entity_id TEXT NOT NULL, field TEXT NOT NULL, group_id TEXT NOT NULL,
       mine_json TEXT NOT NULL, theirs_json TEXT NOT NULL, server_version INTEGER NOT NULL,
       PRIMARY KEY (entity_id, field))`,
    `CREATE TABLE notices (id INTEGER PRIMARY KEY AUTOINCREMENT, group_id TEXT NOT NULL,
       entity_id TEXT NOT NULL, code TEXT NOT NULL, label TEXT NOT NULL, created_at TEXT NOT NULL)`,
  ],
  [
    // Receipt photos waiting for, or in, a background upload.
    `CREATE TABLE uploads (id TEXT PRIMARY KEY, group_id TEXT NOT NULL, expense_id TEXT NOT NULL,
       path TEXT NOT NULL, state TEXT NOT NULL)`,
  ],
  [
    // The expense list in its display order, without sorting the group on every refresh.
    `CREATE INDEX expenses_list ON expenses (group_id, date DESC, created_at DESC, id)
       WHERE deleted = 0`,
  ],
  [
    // Payments already recorded between two people, read with every who-pays-whom.
    `CREATE INDEX settlements_pair ON settlements (group_id, from_user, to_user)`,
  ],
];

export const migrate = async (db: SqlPort): Promise<void> => {
  const current = int((await db.query('PRAGMA user_version'))[0], 'user_version');
  for (let index = current; index < MIGRATIONS.length; index += 1) {
    await db.transaction(async (tx) => {
      for (const statement of MIGRATIONS[index] ?? []) await tx.run(statement);
      await tx.run(`PRAGMA user_version = ${index + 1}`);
    });
  }
};

export const DATA_TABLES = [
  'groups',
  'members',
  'expenses',
  'settlements',
  'ledger',
  'balances',
  'history',
  'outbox',
  'conflicts',
  'notices',
  'uploads',
] as const;

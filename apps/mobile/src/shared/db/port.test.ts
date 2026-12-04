import { createAppDb, writtenTable, type Driver } from './port';

/** A driver that records statements and holds the first one until released. */
const recording = () => {
  const ran: string[] = [];
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let first = true;
  const driver: Driver = async (sql) => {
    ran.push(sql);
    if (first) {
      first = false;
      await held;
    }
    return [];
  };
  return { ran, driver, release: () => release() };
};

describe('the app database queue', () => {
  it('runs short reads and writes before background reads queued earlier', async () => {
    const { ran, driver, release } = recording();
    const db = createAppDb(driver);
    const busy = db.query('busy');
    const list = db.background.query('whole list');
    const balance = db.query('balance');
    const save = db.transaction((tx) => tx.run('insert'));
    release();
    await Promise.all([busy, list, balance, save]);
    expect(ran).toEqual(['busy', 'balance', 'BEGIN IMMEDIATE', 'insert', 'COMMIT', 'whole list']);
  });

  it('never runs a statement inside another caller’s transaction', async () => {
    const { ran, driver, release } = recording();
    const db = createAppDb(driver);
    const save = db.transaction(async (tx) => {
      await tx.run('first');
      await tx.run('second');
    });
    const list = db.background.query('whole list');
    const read = db.query('read');
    release();
    await Promise.all([save, list, read]);
    expect(ran).toEqual(['BEGIN IMMEDIATE', 'first', 'second', 'COMMIT', 'read', 'whole list']);
  });

  it('does not start a long read between the statements of a series of short ones', async () => {
    const { ran, driver, release } = recording();
    const db = createAppDb(driver);
    const busy = db.query('busy');
    const list = db.background.query('whole list');
    // A caller that awaits each statement before sending the next, as readGroupBalances does.
    const series = (async () => {
      await db.query('balances');
      await db.query('counts');
    })();
    release();
    await Promise.all([busy, list, series]);
    expect(ran).toEqual(['busy', 'balances', 'counts', 'whole list']);
  });

  it('announces the tables a committed write touched, and nothing for a rollback', async () => {
    const db = createAppDb(async () => []);
    const seen: string[][] = [];
    db.subscribe((tables) => seen.push([...tables].sort()));
    await db.transaction(async (tx) => {
      await tx.run('INSERT INTO outbox (id) VALUES (?)', ['a']);
      await tx.run('UPDATE expenses SET pending = 1');
      await tx.query('SELECT 1');
    });
    await db.run('DELETE FROM notices WHERE id = ?', [1]);
    await db.query('SELECT * FROM expenses');
    await expect(
      db.transaction(async (tx) => {
        await tx.run('INSERT INTO history (id) VALUES (1)');
        throw new Error('stop');
      }),
    ).rejects.toThrow('stop');
    await new Promise((resolve) => setImmediate(resolve));
    expect(seen).toEqual([['expenses', 'outbox'], ['notices']]);
  });
});

it('loses no background read when a short one starts while the lane is waiting', async () => {
  let open = (): void => undefined;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const ran: string[] = [];
  const db = createAppDb(async (sql) => {
    ran.push(sql);
    if (sql === 'slow') await gate;
    return [];
  });
  const list = db.background.query('whole list');
  // Starts before the background lane's macrotask, and is still running when it fires.
  const slow = db.query('slow');
  await new Promise((resolve) => setTimeout(resolve, 5));
  open();
  await Promise.all([list, slow]);
  expect(ran).toEqual(['slow', 'whole list']);
});

describe('writtenTable', () => {
  it.each([
    ['INSERT INTO expenses (id) VALUES (?)', 'expenses'],
    ['INSERT OR REPLACE INTO conflicts (a) SELECT 1', 'conflicts'],
    ['  update Outbox SET attempts = 1', 'outbox'],
    ['DELETE FROM ledger WHERE source_id IN (SELECT value FROM json_each(?))', 'ledger'],
    ['SELECT * FROM expenses', undefined],
    ['WITH x AS (SELECT 1) SELECT * FROM x', undefined],
    ['BEGIN IMMEDIATE', undefined],
    ['PRAGMA user_version', undefined],
    ['PRAGMA user_version = 4', '*'],
    ['CREATE INDEX a ON b (c)', '*'],
  ])('%s -> %s', (sql, table) => {
    expect(writtenTable(sql)).toBe(table);
  });
});

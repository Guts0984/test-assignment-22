import { open } from '@op-engineering/op-sqlite';
import type { Row } from '@kitty/shared/sync/local/port';
import { perf } from '../perf';
import { createAppDb, type AppDb, type Driver } from './port';

/** Perf builds log every statement slower than this, to find what a screen waits on. */
const SLOW_MS = 4;

const timed =
  (driver: Driver): Driver =>
  async (sql, params) => {
    const t0 = performance.now();
    const rows = await driver(sql, params);
    const ms = performance.now() - t0;
    if (ms >= SLOW_MS) {
      const q = sql.replace(/\s+/g, '_').slice(0, 80);
      perf.event('sql', { ms: Math.round(ms * 10) / 10, rows: rows.length, q });
    }
    return rows;
  };

export const openAppDb = (): AppDb => {
  const connection = open({ name: 'kitty.db' });
  // A commit is appended to the WAL instead of rewriting pages with several fsyncs (each save
  // waited ~25 ms on disk). Killing the app loses nothing; only an OS crash or power loss can roll
  // back the last commits, which the outbox then never sent.
  connection.executeSync('PRAGMA journal_mode = WAL');
  connection.executeSync('PRAGMA synchronous = NORMAL');
  const driver: Driver = async (sql, params) => {
    const result = await connection.execute(sql, [...params]);
    return result.rows as unknown as readonly Row[];
  };
  return createAppDb(perf.enabled ? timed(driver) : driver);
};

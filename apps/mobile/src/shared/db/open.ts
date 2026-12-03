import { open } from '@op-engineering/op-sqlite';
import type { Row } from '@kitty/shared/sync/local/port';
import { createAppDb, type AppDb } from './port';

export const openAppDb = (): AppDb => {
  const connection = open({ name: 'kitty.db' });
  return createAppDb(async (sql, params) => {
    const result = await connection.execute(sql, [...params]);
    return result.rows as unknown as readonly Row[];
  });
};

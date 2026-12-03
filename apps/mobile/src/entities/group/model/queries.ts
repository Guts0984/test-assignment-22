import { int, text, type Sql } from '@kitty/shared/sync/local/port';
import type { Currency } from '@kitty/shared/money/currency';

export type GroupSummary = {
  readonly id: string;
  readonly name: string;
  readonly baseCurrency: Currency;
  readonly ownerId: string;
  readonly myNetMinor: number;
};

export type Member = {
  readonly userId: string;
  readonly name: string;
  readonly active: boolean;
};

export const listGroups = async (db: Sql, userId: string): Promise<GroupSummary[]> => {
  const rows = await db.query(
    `SELECT g.id, g.name, g.base_currency, g.owner_id,
            coalesce((SELECT net_minor FROM balances b WHERE b.group_id = g.id AND b.user_id = ?), 0) AS net
       FROM groups g ORDER BY g.name, g.id`,
    [userId],
  );
  return rows.map((r) => ({
    id: text(r, 'id'),
    name: text(r, 'name'),
    baseCurrency: text(r, 'base_currency') as Currency,
    ownerId: text(r, 'owner_id'),
    myNetMinor: int(r, 'net'),
  }));
};

export const getGroup = async (db: Sql, userId: string, groupId: string) =>
  (await listGroups(db, userId)).find((g) => g.id === groupId) ?? null;

export const listMembers = async (db: Sql, groupId: string): Promise<Member[]> => {
  const rows = await db.query(
    'SELECT user_id, display_name, active FROM members WHERE group_id = ? ORDER BY display_name, user_id',
    [groupId],
  );
  return rows.map((r) => ({
    userId: text(r, 'user_id'),
    name: text(r, 'display_name'),
    active: int(r, 'active') === 1,
  }));
};

export const memberName = (members: readonly Member[], userId: string): string => {
  const found = members.find((m) => m.userId === userId);
  if (!found) return 'Someone';
  return found.active ? found.name : `${found.name} (former member)`;
};

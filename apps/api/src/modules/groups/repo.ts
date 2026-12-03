import { toNumber, type Db, type Tx } from '@kitty/db/client';
import type { GroupRecord } from '@kitty/shared/sync/protocol';
import type { Currency } from '@kitty/shared/money/currency';

/** Two queries for any number of groups. Former members stay listed for history. */
export const loadGroups = async (
  db: Db | Tx,
  groupIds: readonly string[],
): Promise<GroupRecord[]> => {
  if (groupIds.length === 0) return [];
  const groups = await db.group.findMany({ where: { id: { in: [...groupIds] } } });
  const members = await db.$queryRaw<
    { group_id: string; user_id: string; display_name: string; role: string; active: boolean }[]
  >`SELECT m.group_id, m.user_id, u.display_name, m.role, m.removed_at IS NULL AS active
      FROM group_members m JOIN users u ON u.id = m.user_id
     WHERE m.group_id = ANY(${[...groupIds]}::uuid[])
     ORDER BY m.user_id`;
  return groups.map((group) => ({
    id: group.id,
    name: group.name,
    baseCurrency: group.baseCurrency as Currency,
    ownerId: group.ownerId,
    version: toNumber(group.version),
    members: members
      .filter((m) => m.group_id === group.id)
      .map((m) => ({
        userId: m.user_id,
        displayName: m.display_name,
        role: m.role === 'owner' ? ('owner' as const) : ('member' as const),
        active: m.active,
      })),
  }));
};

export const activeGroupIds = async (db: Db | Tx, userId: string): Promise<string[]> =>
  (await db.groupMember.findMany({ where: { userId, removedAt: null } })).map((m) => m.groupId);

/** Locks the group row until commit, so versions are handed out in commit order. */
export const bumpVersion = async (tx: Tx, groupId: string): Promise<number> => {
  const updated = await tx.group.update({
    where: { id: groupId },
    data: { version: { increment: 1 } },
  });
  return toNumber(updated.version);
};

export const memberHistory = (
  tx: Tx,
  entry: {
    groupId: string;
    userId: string;
    actorId: string;
    action: 'created' | 'deleted';
    version: number;
    at: Date;
  },
) =>
  tx.history.create({
    data: {
      groupId: entry.groupId,
      entityId: entry.userId,
      entityType: 'member',
      action: entry.action,
      actorId: entry.actorId,
      at: entry.at,
      version: BigInt(entry.version),
      changes: [],
    },
  });

import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';
import type { createGroupSchema } from '@kitty/shared/schemas/api';
import type { GroupRecord } from '@kitty/shared/sync/protocol';
import { apiError } from '../../common/errors';
import { CORE, type Core } from '../../infra/core';
import { activeGroupIds, bumpVersion, loadGroups, memberHistory } from './repo';

@Injectable()
export class GroupsService {
  constructor(@Inject(CORE) private readonly core: Core) {}

  async get(groupId: string): Promise<GroupRecord> {
    const [group] = await loadGroups(this.core.db, [groupId]);
    if (!group) throw apiError('NOT_FOUND');
    return group;
  }

  async list(userId: string): Promise<{ groups: GroupRecord[] }> {
    const ids = await activeGroupIds(this.core.db, userId);
    return { groups: await loadGroups(this.core.db, ids) };
  }

  /** Idempotent by client id: repeating it returns the same group. */
  async create(userId: string, input: z.infer<typeof createGroupSchema>): Promise<GroupRecord> {
    await this.core.db.$transaction(async (tx) => {
      const inserted = await tx.$executeRaw`
        INSERT INTO groups (id, name, base_currency, owner_id, version)
        VALUES (${input.id}::uuid, ${input.name}, ${input.baseCurrency}, ${userId}::uuid, 1)
        ON CONFLICT (id) DO NOTHING`;
      if (inserted === 0) {
        const existing = await tx.group.findUnique({ where: { id: input.id } });
        if (existing?.ownerId !== userId) throw apiError('ID_CONFLICT');
        return;
      }
      await tx.groupMember.create({ data: { groupId: input.id, userId, role: 'owner' } });
      await memberHistory(tx, {
        groupId: input.id,
        userId,
        actorId: userId,
        action: 'created',
        version: 1,
        at: this.core.now(),
      });
    });
    await this.core.realtime.join(userId, input.id);
    return this.get(input.id);
  }

  /** The owner removes members; anyone may leave. Access ends with this transaction. */
  async removeMember(groupId: string, actorId: string, userId: string): Promise<void> {
    const now = this.core.now();
    const changed = await this.core.db.$transaction(async (tx) => {
      const version = await bumpVersion(tx, groupId);
      const group = await tx.group.findUniqueOrThrow({ where: { id: groupId } });
      if (actorId !== userId && group.ownerId !== actorId) throw apiError('OWNER_REQUIRED');
      if (userId === group.ownerId) throw apiError('OWNER_CANNOT_LEAVE');
      const { count } = await tx.groupMember.updateMany({
        where: { groupId, userId, removedAt: null },
        data: { removedAt: now },
      });
      if (count === 0) throw apiError('NOT_FOUND');
      // Links the removed person created or still holds must not let them back in.
      await tx.invite.updateMany({
        where: { groupId, createdBy: userId, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.pushBatch.updateMany({
        where: { groupId, userId, status: 'open' },
        data: { status: 'dropped' },
      });
      await memberHistory(tx, { groupId, userId, actorId, action: 'deleted', version, at: now });
      return version;
    });
    // After commit: the sockets leave first, then the rest of the group hears about it.
    await this.core.realtime.revoke(userId, groupId);
    this.core.realtime.groupChanged(groupId, changed);
  }
}

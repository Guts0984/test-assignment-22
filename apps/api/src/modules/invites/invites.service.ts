import { randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { apiError } from '../../common/errors';
import { CORE, type Core } from '../../infra/core';
import { hashSecret } from '../auth/domain/refresh';
import { bumpVersion, memberHistory } from '../groups/repo';

@Injectable()
export class InvitesService {
  constructor(@Inject(CORE) private readonly core: Core) {}

  async create(groupId: string, userId: string) {
    const { db, env } = this.core;
    const now = this.core.now();
    const code = randomBytes(32).toString('base64url');
    const expiresAt = new Date(now.getTime() + env.INVITE_TTL_DAYS * 86_400_000);
    await db.invite.create({
      data: {
        id: randomUUID(),
        groupId,
        codeHash: hashSecret(env.REFRESH_TOKEN_PEPPER, code),
        createdBy: userId,
        createdAt: now,
        expiresAt,
      },
    });
    const url = new URL(`/i/${code}`, env.PUBLIC_WEB_ORIGIN).toString();
    return { code, url, expiresAt: expiresAt.toISOString() };
  }

  async revokeAll(groupId: string, userId: string): Promise<void> {
    const group = await this.core.db.group.findUniqueOrThrow({ where: { id: groupId } });
    if (group.ownerId !== userId) throw apiError('OWNER_REQUIRED');
    await this.core.db.invite.updateMany({
      where: { groupId, revokedAt: null },
      data: { revokedAt: this.core.now() },
    });
  }

  /** Same answer for unknown, expired and revoked codes. */
  private async find(code: string) {
    const invite = await this.core.db.invite.findUnique({
      where: { codeHash: hashSecret(this.core.env.REFRESH_TOKEN_PEPPER, code) },
    });
    if (!invite || invite.revokedAt || invite.expiresAt <= this.core.now()) {
      throw apiError('INVITE_INVALID');
    }
    return invite;
  }

  async preview(code: string, userId: string) {
    const invite = await this.find(code);
    const group = await this.core.db.group.findUniqueOrThrow({ where: { id: invite.groupId } });
    const members = await this.core.db.groupMember.findMany({
      where: { groupId: group.id, removedAt: null },
    });
    return {
      groupId: group.id,
      groupName: group.name,
      memberCount: members.length,
      alreadyMember: members.some((m) => m.userId === userId),
    };
  }

  /** Idempotent. A removed member needs a link created after the removal. */
  async accept(code: string, userId: string): Promise<string> {
    const invite = await this.find(code);
    const { groupId } = invite;
    const now = this.core.now();
    let joinedAt: number | undefined;
    await this.core.db.$transaction(async (tx) => {
      const version = await bumpVersion(tx, groupId);
      const existing = await tx.groupMember.findUnique({
        where: { groupId_userId: { groupId, userId } },
      });
      if (existing && !existing.removedAt) return;

      if (existing?.removedAt && invite.createdAt <= existing.removedAt) {
        throw apiError('INVITE_INVALID');
      }
      await tx.groupMember.upsert({
        where: { groupId_userId: { groupId, userId } },
        create: { groupId, userId, role: 'member', joinedAt: now },
        update: { removedAt: null, joinedAt: now },
      });
      await memberHistory(tx, {
        groupId,
        userId,
        actorId: userId,
        action: 'created',
        version,
        at: now,
      });
      joinedAt = version;
    });
    if (joinedAt !== undefined) {
      await this.core.realtime.join(userId, groupId);
      this.core.realtime.groupChanged(groupId, joinedAt);
    }
    return groupId;
  }
}

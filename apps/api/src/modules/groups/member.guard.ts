// Membership is read from Postgres on every request, so removal takes effect at once.
import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { z } from 'zod';
import type { AuthedRequest } from '../../common/auth.guard';
import { apiError } from '../../common/errors';
import { CORE, type Core } from '../../infra/core';
import { accessOf } from './domain/access';

@Injectable()
export class GroupMemberGuard implements CanActivate {
  constructor(@Inject(CORE) private readonly core: Core) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const groupId = z.uuid().safeParse(req.params.groupId);
    if (!groupId.success) {
      throw apiError('VALIDATION_FAILED', [{ path: 'groupId', issue: 'invalid_uuid' }]);
    }
    if (!req.identity) throw apiError('UNAUTHORIZED');
    const membership = await this.core.db.groupMember.findUnique({
      where: { groupId_userId: { groupId: groupId.data, userId: req.identity.userId } },
    });
    const access = accessOf(membership);
    if (access === 'unknown') throw apiError('NOT_FOUND');
    if (access === 'revoked') throw apiError('GROUP_ACCESS_REVOKED');
    return true;
  }
}

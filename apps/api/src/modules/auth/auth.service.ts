import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@kitty/db/client';
import { hash, verify } from '@node-rs/argon2';
import type { z } from 'zod';
import type { loginSchema, refreshSchema, registerSchema } from '@kitty/shared/schemas/api';
import { apiError } from '../../common/errors';
import { CORE, type Core } from '../../infra/core';
import { hashSecret } from './domain/refresh';
import { revokeFamily, rotate, startFamily } from './repo/sessions';

type Device = { deviceId: string; platform: string };
type User = { id: string; email: string; displayName: string };

@Injectable()
export class AuthService {
  private readonly dummyHash: Promise<string>;

  constructor(@Inject(CORE) private readonly core: Core) {
    this.dummyHash = this.hashPassword(randomUUID());
  }

  private hashPassword(password: string): Promise<string> {
    const { env } = this.core;
    return hash(password, {
      memoryCost: env.ARGON2_MEMORY_KIB,
      timeCost: env.ARGON2_TIME_COST,
      parallelism: env.ARGON2_PARALLELISM,
    });
  }

  private async session(user: User, device: Device) {
    const { db, env, accessTokens } = this.core;
    const now = this.core.now();
    const refreshToken = await db.$transaction(async (tx) => {
      // A new sign-in takes the installation over: earlier sessions on it end.
      const previous = await tx.device.findUnique({ where: { id: device.deviceId } });
      const switched = previous !== null && previous.userId !== user.id;
      await tx.device.upsert({
        where: { id: device.deviceId },
        create: { id: device.deviceId, userId: user.id, platform: device.platform },
        update: {
          userId: user.id,
          platform: device.platform,
          revokedAt: null,
          ...(switched ? { pushToken: null } : {}),
        },
      });
      await tx.refreshToken.updateMany({
        where: { deviceId: device.deviceId, revokedAt: null },
        data: { revokedAt: now },
      });
      return startFamily(tx, env, { userId: user.id, deviceId: device.deviceId, now });
    });
    const accessToken = await accessTokens.sign({ userId: user.id, deviceId: device.deviceId });
    return {
      user: { id: user.id, email: user.email, displayName: user.displayName },
      tokens: { accessToken, refreshToken, expiresInSec: accessTokens.ttlSec },
    };
  }

  async register(input: z.infer<typeof registerSchema>) {
    const passwordHash = await this.hashPassword(input.password);
    try {
      const user = await this.core.db.user.create({
        data: {
          id: randomUUID(),
          email: input.email,
          passwordHash,
          displayName: input.displayName,
        },
      });
      return await this.session(user, input);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw apiError('EMAIL_TAKEN');
      }
      throw error;
    }
  }

  async login(input: z.infer<typeof loginSchema>) {
    const user = await this.core.db.user.findUnique({ where: { email: input.email } });
    // Verify against a dummy hash for unknown emails, so timing and answer are the same.
    const matches = await verify(user?.passwordHash ?? (await this.dummyHash), input.password);
    if (!user || !matches) throw apiError('INVALID_CREDENTIALS');
    return this.session(user, input);
  }

  async refresh(input: z.infer<typeof refreshSchema>) {
    const { db, env, accessTokens } = this.core;
    const result = await rotate(db, env, {
      token: input.refreshToken,
      deviceId: input.deviceId,
      now: this.core.now(),
    });
    if (result.kind === 'invalid') throw apiError('REFRESH_INVALID');
    if (result.kind === 'reused') throw apiError('REFRESH_REUSED');
    const accessToken = await accessTokens.sign({
      userId: result.userId,
      deviceId: input.deviceId,
    });
    return { accessToken, refreshToken: result.refreshToken, expiresInSec: accessTokens.ttlSec };
  }

  /** Ends the session and removes the push registration. Unknown tokens succeed silently. */
  async logout(input: z.infer<typeof refreshSchema>): Promise<void> {
    const { db, env } = this.core;
    const now = this.core.now();
    const tokenHash = hashSecret(env.REFRESH_TOKEN_PEPPER, input.refreshToken);
    await db.$transaction(async (tx) => {
      const stored = await tx.refreshToken.findUnique({ where: { tokenHash } });
      if (!stored || stored.deviceId !== input.deviceId) return;
      await revokeFamily(tx, stored.familyId, now);
      await tx.device.updateMany({
        where: { id: stored.deviceId, userId: stored.userId },
        data: { pushToken: null, revokedAt: now },
      });
    });
    this.core.realtime.disconnectDevice(input.deviceId);
  }

  async me(userId: string): Promise<User> {
    const user = await this.core.db.user.findUnique({ where: { id: userId } });
    if (!user) throw apiError('UNAUTHORIZED');
    return { id: user.id, email: user.email, displayName: user.displayName };
  }
}

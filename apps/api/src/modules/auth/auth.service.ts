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

  /**
   * A device id another account is signed in on is refused, so knowing someone's id ends
   * nothing of theirs. The phone then picks a new id. After a logout the id is free again.
   */
  private async assertDeviceFree(deviceId: string, userId?: string): Promise<void> {
    const busy = await this.core.db.refreshToken.findFirst({
      where: {
        deviceId,
        revokedAt: null,
        rotatedAt: null,
        expiresAt: { gt: this.core.now() },
        ...(userId ? { userId: { not: userId } } : {}),
      },
      select: { id: true },
    });
    if (busy) throw apiError('DEVICE_IN_USE');
  }

  private async session(user: User, device: Device) {
    const { db, env, accessTokens } = this.core;
    const now = this.core.now();
    let switched = false;
    const refreshToken = await db.$transaction(async (tx) => {
      // A new sign-in takes the installation over: earlier sessions on it end.
      const previous = await tx.device.findUnique({ where: { id: device.deviceId } });
      switched = previous !== null && previous.userId !== user.id;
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
    if (switched) await this.core.revocations.revoke(device.deviceId);
    const accessToken = await accessTokens.sign({ userId: user.id, deviceId: device.deviceId });
    return {
      user: { id: user.id, email: user.email, displayName: user.displayName },
      tokens: { accessToken, refreshToken, expiresInSec: accessTokens.ttlSec },
    };
  }

  async register(input: z.infer<typeof registerSchema>) {
    await this.assertDeviceFree(input.deviceId);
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
    await this.assertDeviceFree(input.deviceId, user.id);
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
    if (result.kind === 'reused') {
      await this.core.revocations.revoke(result.deviceId);
      this.core.realtime.disconnectDevice(result.deviceId);
      throw apiError('REFRESH_REUSED');
    }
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
    const ended = await db.$transaction(async (tx) => {
      const stored = await tx.refreshToken.findUnique({ where: { tokenHash } });
      if (!stored || stored.deviceId !== input.deviceId) return false;
      await revokeFamily(tx, stored.familyId, now);
      await tx.device.updateMany({
        where: { id: stored.deviceId, userId: stored.userId },
        data: { pushToken: null, revokedAt: now },
      });
      return true;
    });
    // Only the holder of the session may end it, so a guessed device id changes nothing.
    if (!ended) return;
    await this.core.revocations.revoke(input.deviceId);
    this.core.realtime.disconnectDevice(input.deviceId);
  }

  async me(userId: string): Promise<User> {
    const user = await this.core.db.user.findUnique({ where: { id: userId } });
    if (!user) throw apiError('UNAUTHORIZED');
    return { id: user.id, email: user.email, displayName: user.displayName };
  }
}

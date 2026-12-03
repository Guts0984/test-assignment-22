// Refresh token storage. Rotation and family revocation are single conditional statements.
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Db, Tx } from '@kitty/db/client';
import type { Env } from '../../../config/env';
import { decideRefresh, hashSecret, newRefreshToken, nextRefreshToken } from '../domain/refresh';

type Issue = { userId: string; deviceId: string; familyId: string; token: string; now: Date };

const insert = (tx: Tx, env: Env, issue: Issue) =>
  tx.refreshToken.create({
    data: {
      id: randomUUID(),
      familyId: issue.familyId,
      userId: issue.userId,
      deviceId: issue.deviceId,
      tokenHash: hashSecret(env.REFRESH_TOKEN_PEPPER, issue.token),
      createdAt: issue.now,
      expiresAt: new Date(issue.now.getTime() + env.REFRESH_TTL_DAYS * 86_400_000),
    },
  });

export const startFamily = async (
  tx: Tx,
  env: Env,
  who: { userId: string; deviceId: string; now: Date },
): Promise<string> => {
  const token = newRefreshToken();
  await insert(tx, env, { ...who, familyId: randomUUID(), token });
  return token;
};

export const knownDevice =
  (db: Db) =>
  async (email: string, deviceId: unknown): Promise<boolean> => {
    const id = z.uuid().safeParse(deviceId);
    if (!id.success) return false;
    const device = await db.device.findUnique({ where: { id: id.data } });
    if (!device) return false;
    const user = await db.user.findUnique({ where: { id: device.userId } });
    return user?.email === email;
  };

export const revokeFamily = (tx: Tx, familyId: string, now: Date) =>
  tx.refreshToken.updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: now } });

export type Rotation =
  | { kind: 'ok'; userId: string; refreshToken: string }
  | { kind: 'invalid' }
  | { kind: 'reused'; deviceId: string };

export const rotate = (
  db: Db,
  env: Env,
  input: { token: string; deviceId: string; now: Date },
): Promise<Rotation> =>
  db.$transaction(async (tx) => {
    const { token, deviceId, now } = input;
    const tokenHash = hashSecret(env.REFRESH_TOKEN_PEPPER, token);
    const successorToken = nextRefreshToken(env.REFRESH_TOKEN_PEPPER, token);
    // The row lock serializes parallel refreshes of the same token on both api copies.
    await tx.$queryRaw`SELECT id FROM refresh_tokens WHERE token_hash = ${tokenHash} FOR UPDATE`;
    const stored = await tx.refreshToken.findUnique({ where: { tokenHash } });
    const successor = await tx.refreshToken.findUnique({
      where: { tokenHash: hashSecret(env.REFRESH_TOKEN_PEPPER, successorToken) },
    });
    const decision = decideRefresh({
      token: stored,
      successor,
      deviceId,
      now,
      graceMs: env.REFRESH_GRACE_MS,
    });
    if (!stored || decision === 'invalid') return { kind: 'invalid' };
    if (decision === 'reuse') {
      // Returned, not thrown, so the revocation commits.
      await revokeFamily(tx, stored.familyId, now);
      return { kind: 'reused', deviceId: stored.deviceId };
    }
    if (decision === 'rotate') {
      await tx.refreshToken.update({ where: { id: stored.id }, data: { rotatedAt: now } });
      await insert(tx, env, {
        userId: stored.userId,
        deviceId,
        familyId: stored.familyId,
        token: successorToken,
        now,
      });
    }
    return { kind: 'ok', userId: stored.userId, refreshToken: successorToken };
  });

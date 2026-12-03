import { createHmac, randomBytes } from 'node:crypto';

export const newRefreshToken = (): string => randomBytes(32).toString('base64url');

export const hashSecret = (pepper: string, value: string): string =>
  createHmac('sha256', pepper).update(`hash:${value}`).digest('base64url');

/**
 * The successor is derived from its parent, so a retry within the grace window (a lost
 * response or two parallel refreshes) gets the same token instead of forking the family.
 */
export const nextRefreshToken = (pepper: string, token: string): string =>
  createHmac('sha256', pepper).update(`next:${token}`).digest('base64url');

export type StoredToken = {
  readonly deviceId: string;
  readonly expiresAt: Date;
  readonly rotatedAt: Date | null;
  readonly revokedAt: Date | null;
};

export type RefreshDecision = 'rotate' | 'replay' | 'invalid' | 'reuse';

export const decideRefresh = (input: {
  readonly token: StoredToken | null;
  readonly successor: StoredToken | null;
  readonly deviceId: string;
  readonly now: Date;
  readonly graceMs: number;
}): RefreshDecision => {
  const { token, successor, deviceId, now, graceMs } = input;
  if (!token || token.revokedAt || token.expiresAt <= now) return 'invalid';
  if (token.deviceId !== deviceId) return 'reuse';
  if (!token.rotatedAt) return 'rotate';
  const recent = now.getTime() - token.rotatedAt.getTime() <= graceMs;
  const untouched = successor !== null && !successor.rotatedAt && !successor.revokedAt;
  return recent && untouched ? 'replay' : 'reuse';
};

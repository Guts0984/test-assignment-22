// Ending a session must also end its short-lived access tokens. Disposable state: if Redis
// is lost or down, such a token lives out its normal lifetime and nothing else changes.
import type Redis from 'ioredis';

export const createRevocations = (deps: {
  redis: Redis;
  prefix: string;
  ttlSec: number;
  now: () => Date;
}) => {
  const key = (deviceId: string): string => `${deps.prefix}:revoked:${deviceId}`;
  return {
    revoke: async (deviceId: string): Promise<void> => {
      if (deps.redis.status !== 'ready') return;
      await deps.redis
        .set(key(deviceId), String(deps.now().getTime()), 'EX', deps.ttlSec)
        .catch(() => undefined);
    },
    /** Tokens of this device issued before this moment are dead. */
    revokedAt: async (deviceId: string): Promise<number | undefined> => {
      if (deps.redis.status !== 'ready') return undefined;
      const value = await deps.redis.get(key(deviceId)).catch(() => null);
      return value === null ? undefined : Number(value);
    },
  };
};

export type Revocations = ReturnType<typeof createRevocations>;

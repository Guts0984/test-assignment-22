import { createHash } from 'node:crypto';
import type { Request } from 'express';
import type { Env } from '../../config/env';
import type { Limit } from './limiter';

export type Identity = { readonly userId: string; readonly deviceId: string };
export type PolicyName = 'login' | 'register' | 'refresh' | 'invite' | 'sync' | 'upload';

type Bucket = {
  readonly key: string;
  readonly limit: Limit;
  /** Checked only after every earlier bucket allowed the request. */
  readonly skip?: () => Promise<boolean>;
};
export type Policy = {
  readonly onOutage: 'memory' | 'open';
  readonly buckets: (req: Request, who?: Identity) => readonly Bucket[] | Promise<Bucket[]>;
};

const hashed = (value: string): string => createHash('sha256').update(value).digest('base64url');

/** Has this installation signed in to this account before? */
export type KnownDevice = (email: string, deviceId: unknown) => Promise<boolean>;

const emailOf = (body: unknown): string | undefined => {
  const email = (body as { email?: unknown } | undefined)?.email;
  return typeof email === 'string' ? email.trim().toLowerCase().slice(0, 320) : undefined;
};

/** Anonymous endpoints are keyed by real client IP, authenticated ones by device. */
export const createPolicies = (env: Env, knownDevice: KnownDevice): Record<PolicyName, Policy> => {
  const byIp = (name: string, max: number, windowSec: number) => (req: Request) => [
    { key: `${name}:ip:${req.ip ?? 'unknown'}`, limit: { max, windowSec } },
  ];
  return {
    // Nobody may be locked out by other people's guesses. Guessing is limited per source
    // (IP, and account plus IP). The account-wide bucket, which stops many IPs guessing one
    // password, never applies to a device that has signed in to that account before.
    login: {
      onOutage: 'memory',
      buckets: async (req) => {
        const buckets: Bucket[] = byIp(
          'login',
          env.RL_LOGIN_IP_MAX,
          env.RL_LOGIN_IP_WINDOW_SEC,
        )(req);
        const email = emailOf(req.body);
        if (!email) return buckets;
        const limit = { max: env.RL_LOGIN_EMAIL_MAX, windowSec: env.RL_LOGIN_EMAIL_WINDOW_SEC };
        buckets.push({ key: `login:email-ip:${hashed(email)}:${req.ip ?? 'unknown'}`, limit });
        const deviceId = (req.body as { deviceId?: unknown }).deviceId;
        // Checked last and only if every bucket above allowed the request, so a blocked
        // source costs the database nothing.
        buckets.push({
          key: `login:email:${hashed(email)}`,
          limit,
          skip: () => knownDevice(email, deviceId),
        });
        return buckets;
      },
    },
    register: {
      onOutage: 'memory',
      buckets: byIp('register', env.RL_REGISTER_IP_MAX, env.RL_REGISTER_IP_WINDOW_SEC),
    },
    refresh: {
      onOutage: 'memory',
      buckets: byIp('refresh', env.RL_REFRESH_IP_MAX, env.RL_REFRESH_IP_WINDOW_SEC),
    },
    invite: {
      onOutage: 'memory',
      buckets: byIp('invite', env.RL_INVITE_IP_MAX, env.RL_INVITE_IP_WINDOW_SEC),
    },
    upload: {
      onOutage: 'open',
      buckets: (_req, who) =>
        who
          ? [
              {
                key: `upload:user:${who.userId}`,
                limit: { max: env.RL_UPLOAD_USER_MAX, windowSec: env.RL_UPLOAD_USER_WINDOW_SEC },
              },
            ]
          : [],
    },
    sync: {
      onOutage: 'open',
      buckets: (_req, who) =>
        who
          ? [
              {
                key: `sync:device:${who.userId}:${who.deviceId}`,
                limit: { max: env.RL_SYNC_DEVICE_MAX, windowSec: env.RL_SYNC_DEVICE_WINDOW_SEC },
              },
            ]
          : [],
    },
  };
};

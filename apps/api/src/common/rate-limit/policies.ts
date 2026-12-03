import { createHash } from 'node:crypto';
import type { Request } from 'express';
import type { Env } from '../../config/env';
import type { Limit } from './limiter';

export type Identity = { readonly userId: string; readonly deviceId: string };
export type PolicyName = 'login' | 'register' | 'refresh' | 'invite' | 'sync' | 'upload';

type Bucket = { readonly key: string; readonly limit: Limit };
export type Policy = {
  readonly onOutage: 'memory' | 'open';
  readonly buckets: (req: Request, who?: Identity) => readonly Bucket[];
};

const hashed = (value: string): string => createHash('sha256').update(value).digest('base64url');

const emailOf = (body: unknown): string | undefined => {
  const email = (body as { email?: unknown } | undefined)?.email;
  return typeof email === 'string' ? email.trim().toLowerCase().slice(0, 320) : undefined;
};

/** Anonymous endpoints are keyed by real client IP, authenticated ones by device. */
export const createPolicies = (env: Env): Record<PolicyName, Policy> => {
  const byIp = (name: string, max: number, windowSec: number) => (req: Request) => [
    { key: `${name}:ip:${req.ip ?? 'unknown'}`, limit: { max, windowSec } },
  ];
  return {
    login: {
      onOutage: 'memory',
      buckets: (req) => {
        const email = emailOf(req.body);
        return [
          ...byIp('login', env.RL_LOGIN_IP_MAX, env.RL_LOGIN_IP_WINDOW_SEC)(req),
          ...(email
            ? [
                {
                  key: `login:email:${hashed(email)}`,
                  limit: {
                    max: env.RL_LOGIN_EMAIL_MAX,
                    windowSec: env.RL_LOGIN_EMAIL_WINDOW_SEC,
                  },
                },
              ]
            : []),
        ];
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

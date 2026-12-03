import { jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';
import type { Identity } from '../../../common/rate-limit/policies';

const claims = z.object({ sub: z.uuid(), did: z.uuid(), ims: z.number().int() });

export const createAccessTokens = (deps: {
  secret: string;
  ttlSec: number;
  now: () => Date;
  revokedAt: (deviceId: string) => Promise<number | undefined>;
}) => {
  const key = new TextEncoder().encode(deps.secret);
  return {
    ttlSec: deps.ttlSec,
    sign: (identity: Identity): Promise<string> => {
      const issuedAt = Math.floor(deps.now().getTime() / 1000);
      return new SignJWT({ did: identity.deviceId, ims: deps.now().getTime() })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(identity.userId)
        .setIssuedAt(issuedAt)
        .setExpirationTime(issuedAt + deps.ttlSec)
        .sign(key);
    },
    /** Undefined unless it is our valid, unexpired HS256 token of a session not yet ended. */
    verify: async (token: string): Promise<Identity | undefined> => {
      try {
        const { payload } = await jwtVerify(token, key, {
          algorithms: ['HS256'],
          currentDate: deps.now(),
          requiredClaims: ['exp', 'sub'],
        });
        const parsed = claims.parse(payload);
        const ended = await deps.revokedAt(parsed.did);
        if (ended !== undefined && parsed.ims < ended) return undefined;
        return { userId: parsed.sub, deviceId: parsed.did };
      } catch {
        return undefined;
      }
    },
  };
};

export type AccessTokens = ReturnType<typeof createAccessTokens>;

import { jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';
import type { Identity } from '../../../common/rate-limit/policies';

const claims = z.object({ sub: z.uuid(), did: z.uuid() });

export const createAccessTokens = (deps: { secret: string; ttlSec: number; now: () => Date }) => {
  const key = new TextEncoder().encode(deps.secret);
  return {
    ttlSec: deps.ttlSec,
    sign: (identity: Identity): Promise<string> => {
      const issuedAt = Math.floor(deps.now().getTime() / 1000);
      return new SignJWT({ did: identity.deviceId })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(identity.userId)
        .setIssuedAt(issuedAt)
        .setExpirationTime(issuedAt + deps.ttlSec)
        .sign(key);
    },
    /** Undefined for anything that is not a valid, unexpired HS256 token of ours. */
    verify: async (token: string): Promise<Identity | undefined> => {
      try {
        const { payload } = await jwtVerify(token, key, {
          algorithms: ['HS256'],
          currentDate: deps.now(),
          requiredClaims: ['exp', 'sub'],
        });
        const parsed = claims.parse(payload);
        return { userId: parsed.sub, deviceId: parsed.did };
      } catch {
        return undefined;
      }
    },
  };
};

export type AccessTokens = ReturnType<typeof createAccessTokens>;

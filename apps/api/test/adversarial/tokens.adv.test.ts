import { randomUUID } from 'node:crypto';
import { SignJWT, UnsecuredJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { burst, client, register } from '../attacker/client';
import { startApi, type TestApi } from '../attacker/server';

let api: TestApi;
beforeAll(async () => {
  api = await startApi();
});
afterAll(async () => {
  await api.stop();
});

const refresh = (refreshToken: string, deviceId: string) =>
  client({ port: api.port }).post('/auth/refresh', { body: { refreshToken, deviceId } });

const me = (token: string) => client({ port: api.port, token }).get('/me');

describe('access tokens', () => {
  it('rejects tampered, unsigned, foreign-key and expired tokens', async () => {
    const user = await register(api.port);
    expect((await me(user.accessToken)).status).toBe(200);

    const [header, payload, signature] = user.accessToken.split('.');
    const forgedPayload = Buffer.from(
      JSON.stringify({ sub: randomUUID(), did: user.deviceId, exp: 9_999_999_999 }),
    ).toString('base64url');
    const claims = { did: user.deviceId };
    const unsigned = new UnsecuredJWT(claims)
      .setSubject(user.userId)
      .setExpirationTime('1h')
      .encode();
    const foreign = await new SignJWT(claims)
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(user.userId)
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode('another-secret-another-secret-another'));
    const noExpiry = await new SignJWT(claims)
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(user.userId)
      .sign(new TextEncoder().encode(api.core.env.JWT_ACCESS_SECRET));

    for (const token of [
      `${header}.${forgedPayload}.${signature}`,
      `${header}.${payload}.`,
      unsigned,
      foreign,
      noExpiry,
      'garbage',
    ]) {
      const reply = await me(token);
      expect(reply.status).toBe(401);
      expect(reply.body.error.code).toBe('UNAUTHORIZED');
    }

    api.clock.advance((api.core.env.JWT_ACCESS_TTL_SEC + 5) * 1000);
    expect((await me(user.accessToken)).status).toBe(401);
  });
});

describe('refresh rotation', () => {
  it('revokes the whole family when a rotated token is reused after the grace window', async () => {
    const user = await register(api.port);
    const second = await refresh(user.refreshToken, user.deviceId);
    expect(second.status).toBe(200);
    expect(second.body.refreshToken).not.toBe(user.refreshToken);
    const third = await refresh(second.body.refreshToken, user.deviceId);
    expect(third.status).toBe(200);

    api.clock.advance(api.core.env.REFRESH_GRACE_MS + 1000);
    const stolen = await refresh(user.refreshToken, user.deviceId);
    expect(stolen.status).toBe(401);
    expect(stolen.body.error.code).toBe('REFRESH_REUSED');
    // The legitimate holder of the newest token is signed out too.
    expect((await refresh(third.body.refreshToken, user.deviceId)).status).toBe(401);
  });

  it('revokes the family when a token is used from another device', async () => {
    const user = await register(api.port);
    expect((await refresh(user.refreshToken, randomUUID())).body.error.code).toBe('REFRESH_REUSED');
    expect((await refresh(user.refreshToken, user.deviceId)).status).toBe(401);
  });

  it('survives parallel refreshes of one app and a lost response (20 rounds)', async () => {
    for (let round = 0; round < 20; round += 1) {
      const user = await register(api.port);
      const replies = await burst(5, () => refresh(user.refreshToken, user.deviceId));
      expect(replies.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
      const successors = new Set(replies.map((r) => r.body.refreshToken));
      expect(successors.size).toBe(1);
      const [next] = successors;
      expect((await refresh(next as string, user.deviceId)).status).toBe(200);
    }
  });

  it('does not replay once the successor has itself been used', async () => {
    const user = await register(api.port);
    const second = await refresh(user.refreshToken, user.deviceId);
    await refresh(second.body.refreshToken, user.deviceId);
    expect((await refresh(user.refreshToken, user.deviceId)).body.error.code).toBe(
      'REFRESH_REUSED',
    );
  });
});

describe('logout and secrets', () => {
  it('ends the session and removes the push registration', async () => {
    const user = await register(api.port);
    const registered = await user.http.put('/devices/current', {
      body: { pushToken: 'push-token-123456', platform: 'android' },
    });
    expect(registered.status).toBe(204);
    const out = await client({ port: api.port }).post('/auth/logout', {
      body: { refreshToken: user.refreshToken, deviceId: user.deviceId },
    });
    expect(out.status).toBe(204);
    expect((await refresh(user.refreshToken, user.deviceId)).status).toBe(401);
    const device = await api.core.db.device.findUnique({ where: { id: user.deviceId } });
    expect(device?.pushToken).toBeNull();
    // The old access token cannot register a push token again.
    const again = await user.http.put('/devices/current', {
      body: { pushToken: 'push-token-654321', platform: 'android' },
    });
    expect(again.status).toBe(401);
  });

  it('stops access tokens at once on logout and on family revocation', async () => {
    const leaving = await register(api.port);
    await client({ port: api.port }).post('/auth/logout', {
      body: { refreshToken: leaving.refreshToken, deviceId: leaving.deviceId },
    });
    expect((await me(leaving.accessToken)).status).toBe(401);

    const robbed = await register(api.port);
    const bystander = await register(api.port);
    // The token used from another device: the family dies, and so does its access token.
    expect((await refresh(robbed.refreshToken, randomUUID())).body.error.code).toBe(
      'REFRESH_REUSED',
    );
    expect((await me(robbed.accessToken)).status).toBe(401);
    // A stranger cannot end somebody's session by naming their device.
    await client({ port: api.port }).post('/auth/logout', {
      body: { refreshToken: leaving.refreshToken, deviceId: bystander.deviceId },
    });
    expect((await me(bystander.accessToken)).status).toBe(200);
  });

  it('will not let another account take over a device id that is in use', async () => {
    const owner = await register(api.port);
    const attacker = await register(api.port);
    const takeover = { email: attacker.email, password: attacker.password, platform: 'android' };
    const login = (deviceId: string) =>
      client({ port: api.port }).post('/auth/login', { body: { ...takeover, deviceId } });
    expect((await login(owner.deviceId)).body.error.code).toBe('DEVICE_IN_USE');
    const registered = await client({ port: api.port }).post('/auth/register', {
      body: {
        email: `x-${randomUUID()}@test.dev`,
        password: 'long-enough-password',
        displayName: 'X',
        deviceId: owner.deviceId,
        platform: 'ios',
      },
    });
    expect(registered.body.error.code).toBe('DEVICE_IN_USE');
    // The owner's session is untouched.
    expect((await me(owner.accessToken)).status).toBe(200);
    expect((await refresh(owner.refreshToken, owner.deviceId)).status).toBe(200);
    // The owner signs in again on their own device; after their logout the id is free.
    const again = await client({ port: api.port }).post('/auth/login', {
      body: {
        email: owner.email,
        password: owner.password,
        deviceId: owner.deviceId,
        platform: 'android',
      },
    });
    expect(again.status).toBe(200);
    await client({ port: api.port }).post('/auth/logout', {
      body: { refreshToken: again.body.tokens.refreshToken, deviceId: owner.deviceId },
    });
    expect((await login(owner.deviceId)).status).toBe(200);
  });

  it('answers unknown email and wrong password identically', async () => {
    const user = await register(api.port);
    const attempt = (email: string) =>
      client({ port: api.port }).post('/auth/login', {
        body: { email, password: 'wrong-password', deviceId: randomUUID(), platform: 'ios' },
      });
    const known = await attempt(user.email);
    const unknown = await attempt(`nobody-${randomUUID()}@test.dev`);
    expect(known.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect({ ...known.body.error, requestId: '' }).toEqual({
      ...unknown.body.error,
      requestId: '',
    });
  });

  it('writes no password or token to the logs, even for failing requests', async () => {
    const user = await register(api.port);
    await client({ port: api.port }).post('/auth/login', {
      body: {
        email: user.email,
        password: user.password,
        deviceId: user.deviceId,
        platform: 'ios',
      },
    });
    await refresh(user.refreshToken, user.deviceId);
    await client({ port: api.port }).post('/auth/login', {
      raw: `{"password":"${user.password}",`,
      headers: { 'content-type': 'application/json' },
    });
    await user.http.get('/me');
    const logs = api.logs();
    expect(logs).toContain('/auth/login');
    for (const secret of [user.password, user.accessToken, user.refreshToken]) {
      expect(logs).not.toContain(secret);
    }
  });

  it('stores only hashes', async () => {
    const user = await register(api.port);
    const stored = await api.core.db.user.findUnique({ where: { id: user.userId } });
    expect(stored?.passwordHash).toMatch(/^\$argon2id\$/);
    const tokens = await api.core.db.refreshToken.findMany({ where: { userId: user.userId } });
    expect(JSON.stringify(tokens)).not.toContain(user.refreshToken);
  });
});

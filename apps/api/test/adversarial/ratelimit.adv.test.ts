import { randomUUID } from 'node:crypto';
import { createTempDb } from '@kitty/db/testing/temp-db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { burst, client, register } from '../attacker/client';
import { startApi, type TestApi } from '../attacker/server';

let temp: Awaited<ReturnType<typeof createTempDb>>;
// Two copies sharing one database and one Redis key space, like behind nginx.
let a: TestApi;
let b: TestApi;

const limits = {
  RL_LOGIN_IP_MAX: '10',
  RL_LOGIN_EMAIL_MAX: '5',
  RL_KEY_PREFIX: `rl-${randomUUID()}`,
};

beforeAll(async () => {
  temp = await createTempDb();
  a = await startApi(limits, { databaseUrl: temp.url });
  b = await startApi(limits, { databaseUrl: temp.url });
});
afterAll(async () => {
  await a.stop();
  await b.stop();
  await temp.drop();
});

const login = (port: number, ip: string, email: string, headers: Record<string, string> = {}) =>
  client({ port, ip }).post('/auth/login', {
    body: { email, password: 'wrong-password', deviceId: randomUUID(), platform: 'android' },
    headers,
  });
const someone = () => `x-${randomUUID()}@test.dev`;

describe('login limiter', () => {
  it('stops a flooding IP with Retry-After while other IPs keep working', async () => {
    const flood = await burst(40, (i) => login(i % 2 ? a.port : b.port, '127.0.0.2', someone()));
    // Atomic across both copies: exactly the limit gets through, whatever the timing.
    expect(flood.filter((r) => r.status === 401)).toHaveLength(10);
    const blocked = flood.filter((r) => r.status === 429);
    expect(blocked).toHaveLength(30);
    expect(blocked[0]?.body.error.code).toBe('RATE_LIMITED');
    expect(Number(blocked[0]?.headers['retry-after'])).toBeGreaterThan(0);

    for (const ip of ['127.0.0.3', '127.0.0.4']) {
      expect((await login(a.port, ip, someone())).status).toBe(401);
    }
  });

  it('ignores a spoofed X-Forwarded-For, for the attacker and against a victim', async () => {
    const spoofed = await burst(30, (i) =>
      login(a.port, '127.0.0.5', someone(), { 'x-forwarded-for': `10.0.0.${i}` }),
    );
    expect(spoofed.filter((r) => r.status === 401)).toHaveLength(10);
    // Claiming to be the victim does not consume the victim's budget.
    await burst(30, () =>
      login(a.port, '127.0.0.5', someone(), { 'x-forwarded-for': '127.0.0.6' }),
    );
    expect((await login(a.port, '127.0.0.6', someone())).status).toBe(401);
  });

  it('also limits guessing one account from many IPs', async () => {
    const email = someone();
    const replies = await burst(20, (i) => login(a.port, `127.0.1.${i + 1}`, email));
    expect(replies.filter((r) => r.status === 401)).toHaveLength(5);
    expect(replies.filter((r) => r.status === 429)).toHaveLength(15);
  });

  it('never locks the owner out of a device they have signed in on', async () => {
    const owner = await register(a.port, 'Owner');
    const signIn = (ip: string, deviceId: string) =>
      client({ port: a.port, ip }).post('/auth/login', {
        body: { email: owner.email, password: owner.password, deviceId, platform: 'android' },
      });
    // Sprayed from many addresses until the account-wide limit is long gone.
    await burst(20, (i) => login(a.port, `127.0.2.${i + 1}`, owner.email));
    expect((await signIn('127.0.3.1', owner.deviceId)).status).toBe(200);
    // A device the account has never seen waits with the attacker.
    expect((await signIn('127.0.3.2', randomUUID())).status).toBe(429);
    // The known device is still limited per address, so a stolen device id buys little.
    await burst(10, () => login(a.port, '127.0.3.3', owner.email));
    expect((await signIn('127.0.3.3', owner.deviceId)).status).toBe(429);
  });

  it('does not limit authenticated traffic by IP', async () => {
    const user = await register(a.port);
    const replies = await burst(50, () => user.http.get('/me'));
    expect(replies.every((r) => r.status === 200)).toBe(true);
  });
});

describe('with Redis down', () => {
  it('keeps limiting auth in memory and keeps serving authenticated requests', async () => {
    const api = await startApi({ RL_LOGIN_IP_MAX: '3' });
    try {
      const user = await register(api.port);
      api.core.redis.disconnect();
      const replies = await burst(10, () => login(api.port, '127.0.0.9', someone()));
      expect(replies.filter((r) => r.status === 401)).toHaveLength(3);
      expect(replies.filter((r) => r.status === 429)).toHaveLength(7);
      expect((await user.http.get('/me')).status).toBe(200);
    } finally {
      await api.stop();
    }
  });
});

import { randomUUID } from 'node:crypto';
import { errorResponseSchema } from '@kitty/shared/errors/codes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createGroup, register, type Account, type Reply } from '../attacker/client';
import { createMutation, expenseData } from '../attacker/device';
import { startApi, type TestApi } from '../attacker/server';

let api: TestApi;
let user: Account;
let groupId = '';

beforeAll(async () => {
  api = await startApi();
  user = await register(api.port);
  groupId = await createGroup(user);
});
afterAll(async () => {
  await api.stop();
});

/** The shared format, a client error, and nothing about the internals. */
const expectCleanError = (reply: Reply, label: string): string => {
  expect(`${label} ${reply.status < 500}`).toBe(`${label} true`);
  const parsed = errorResponseSchema.safeParse(reply.body);
  expect(`${label} ${parsed.success}`).toBe(`${label} true`);
  expect(reply.text).not.toMatch(/prisma|select |insert |\.ts:|node_modules|stack/i);
  return parsed.success ? parsed.data.error.code : '';
};

const register_ = {
  email: 'someone@test.dev',
  password: 'long-enough-password',
  displayName: 'Someone',
  deviceId: randomUUID(),
  platform: 'android',
};
const group = { id: randomUUID(), name: 'N', baseCurrency: 'UAH' };

const endpoints: { path: string; method?: string; valid: Record<string, unknown> }[] = [
  { path: '/auth/register', valid: register_ },
  {
    path: '/auth/login',
    valid: { email: 'a@test.dev', password: 'p', deviceId: randomUUID(), platform: 'ios' },
  },
  { path: '/auth/refresh', valid: { refreshToken: 'r'.repeat(43), deviceId: randomUUID() } },
  { path: '/auth/logout', valid: { refreshToken: 'r'.repeat(43), deviceId: randomUUID() } },
  { path: '/groups', valid: group },
  { path: '/sync/push', valid: { deviceId: randomUUID(), mutations: [{ id: randomUUID() }] } },
  { path: '/sync/pull', valid: { cursors: {} } },
  { path: '/groups/:groupId/receipts', valid: { id: randomUUID() } },
  {
    path: '/devices/current',
    method: 'PUT',
    valid: { pushToken: 'p'.repeat(20), platform: 'ios' },
  },
];

const OPAQUE: Record<string, number> = {
  password: 128,
  refreshToken: 200,
  pushToken: 200,
  displayName: 60,
  name: 80,
};

const bad: [string, unknown][] = [
  ['string', 'hello'],
  ['array', []],
  ['number', 5],
  ['null', null],
  ['empty', {}],
];

describe('malformed input', () => {
  it.each(endpoints)('$path rejects every broken body with a coded error', async (endpoint) => {
    const method = endpoint.method ?? 'POST';
    const send = (options: Parameters<Account['http']['send']>[2]) =>
      user.http.send(method, endpoint.path.replace(':groupId', groupId), options);

    for (const [label, body] of bad) {
      const reply = await send({ body });
      expectCleanError(reply, `${endpoint.path} ${label}`);
      expect(reply.status).toBe(400);
    }
    for (const field of Object.keys(endpoint.valid)) {
      for (const wrong of [null, 42, {}, 'x'.repeat(5_000), "'; DROP TABLE users; --"]) {
        // Free-text and opaque fields may legitimately contain any short string.
        if (typeof wrong === 'string' && wrong.length <= (OPAQUE[field] ?? 0)) continue;
        // An empty cursor map is a first sync.
        if (field === 'cursors' && JSON.stringify(wrong) === '{}') continue;
        const reply = await send({ body: { ...endpoint.valid, [field]: wrong } });
        expectCleanError(reply, `${endpoint.path} ${field}=${String(wrong).slice(0, 10)}`);
        expect(reply.status).toBe(400);
      }
    }
    const extra = await send({ body: { ...endpoint.valid, isAdmin: true } });
    expect(expectCleanError(extra, 'extra field')).toBe('VALIDATION_FAILED');
    const broken = await send({ raw: '{"email":' });
    expect(expectCleanError(broken, 'truncated')).toBe('BAD_JSON');
    const huge = await send({ raw: `{"a":"${'x'.repeat(1_100_000)}"}` });
    expect(huge.status).toBe(413);
    expect(expectCleanError(huge, 'huge')).toBe('PAYLOAD_TOO_LARGE');
    const form = await send({
      raw: 'email=a@b.c',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    expect(form.status).toBe(415);
    expectCleanError(form, 'form');
  });

  // Payers and total agree in every case, so only the amount rule itself can refuse them.
  it.each([100.5, 0, -100, 1e15, '100', null])('refuses an expense of %s', async (amount) => {
    const mutation = createMutation(groupId, expenseData(user.userId, [user.userId], 100));
    const reply = await user.http.post('/sync/push', {
      body: {
        deviceId: user.deviceId,
        mutations: [
          {
            ...mutation,
            data: {
              ...mutation.data,
              money: { amountMinor: amount, currency: 'UAH' },
              payers: [{ userId: user.userId, amountMinor: amount }],
            },
          },
        ],
      },
    });
    expect(reply.body.results[0]).toMatchObject({
      status: 'rejected',
      code: 'VALIDATION_FAILED',
    });
    expect(await api.core.db.expense.count({ where: { groupId } })).toBe(0);
  });

  const pushExpense = (overrides: Record<string, unknown>) => {
    const mutation = createMutation(groupId, expenseData(user.userId, [user.userId], 100));
    return user.http.post('/sync/push', {
      body: {
        deviceId: user.deviceId,
        mutations: [{ ...mutation, data: { ...mutation.data, ...overrides } }],
      },
    });
  };

  it.each(['0000-01-01', '9999-12-31', '1999-12-31', '2100-01-01', '2026-02-30'])(
    'refuses the expense date %s',
    async (date) => {
      const before = await api.core.db.expense.count({ where: { groupId } });
      const [result] = (await pushExpense({ date })).body.results;
      expect(result).toMatchObject({ status: 'rejected', code: 'VALIDATION_FAILED' });
      // The phone is told which field failed.
      expect(result.details.map((d: { path: string }) => d.path)).toContain('data.date');
      expect(await api.core.db.expense.count({ where: { groupId } })).toBe(before);
    },
  );

  it('keeps line breaks in a note and refuses other control characters', async () => {
    const accepted = await pushExpense({ note: 'line one\r\nline two\nthree' });
    expect(accepted.body.results[0]).toMatchObject({ status: 'applied' });
    const stored = await api.core.db.expense.findFirst({ where: { groupId, note: { not: '' } } });
    expect(stored?.note).toBe('line one\nline two\nthree');
    const refused = await pushExpense({ note: 'bell\u0007' });
    expect(refused.body.results[0]).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('stores an SQL string as plain text', async () => {
    const id = randomUUID();
    const name = "x'); DROP TABLE groups; --";
    expect((await user.http.post('/groups', { body: { ...group, id, name } })).status).toBe(201);
    expect((await api.core.db.group.findUnique({ where: { id } }))?.name).toBe(name);
    expect(await api.core.db.group.count()).toBeGreaterThanOrEqual(2);
  });

  it('ignores __proto__ without polluting anything', async () => {
    const reply = await user.http.post('/groups', {
      raw: `{"__proto__":{"isAdmin":true},"constructor":{"prototype":{"x":1}},"id":"${randomUUID()}","name":"P","baseCurrency":"UAH"}`,
    });
    expectCleanError(reply, '__proto__');
    expect(({} as { isAdmin?: boolean }).isAdmin).toBeUndefined();
  });

  it('rejects bad path ids, unknown routes and wrong methods in the same format', async () => {
    for (const path of ['/groups/abc', '/groups/1%27%20OR%201=1', `/groups/${groupId}x`]) {
      expect(expectCleanError(await user.http.get(path), path)).toBe('VALIDATION_FAILED');
    }
    expect(expectCleanError(await user.http.get('/nope'), 'unknown')).toBe('NOT_FOUND');
    expect(expectCleanError(await user.http.send('PATCH', '/me'), 'method')).toBe('NOT_FOUND');
  });

  it('turns an unexpected failure into a bare INTERNAL with a request id', async () => {
    const original = api.core.db.user.findUnique;
    api.core.db.user.findUnique = (() => {
      throw new Error('SELECT secret FROM users failed at /srv/app.ts:1');
    }) as typeof original;
    try {
      const reply = await user.http.get('/me');
      expect(reply.status).toBe(500);
      expect(reply.body.error.code).toBe('INTERNAL');
      expect(reply.text).not.toContain('SELECT');
      expect(api.logs()).toContain(reply.body.error.requestId);
    } finally {
      api.core.db.user.findUnique = original;
    }
  });

  it('sends security headers and no server banner', async () => {
    const reply = await client({ port: api.port }).get('/health');
    expect(reply.headers['x-content-type-options']).toBe('nosniff');
    expect(reply.headers['x-powered-by']).toBeUndefined();
    const cross = await client({ port: api.port }).get('/health', {
      headers: { origin: 'https://evil.example' },
    });
    expect(cross.headers['access-control-allow-origin']).toBeUndefined();
  });
});

import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPushServer, type SentPush } from '../src/server.ts';

const apiKey = 'test-key-0123456789';
const server = createPushServer({ apiKey, now: () => new Date('2026-01-01T00:00:00Z') });
let base = '';

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.close();
});

const message = {
  messageId: 'batch-1',
  token: 'device-token-1',
  platform: 'android',
  title: 'Trip',
  body: '<script>alert(1)</script>',
  url: 'kitty://group/g/expense/e',
};

const post = (body: string, key = apiKey) =>
  fetch(`${base}/send`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body,
  });

const sent = async () => (await (await fetch(`${base}/sent`)).json()) as SentPush[];

describe('push stub', () => {
  it('rejects a wrong key, bad JSON, unknown fields and an oversized body', async () => {
    expect((await post(JSON.stringify(message), 'wrong-key-0000000000')).status).toBe(401);
    expect((await post('{nope')).status).toBe(400);
    expect((await post(JSON.stringify({ ...message, extra: 1 }))).status).toBe(400);
    expect((await post(JSON.stringify({ ...message, body: 'x'.repeat(20_000) }))).status).toBe(413);
    expect(await sent()).toHaveLength(0);
  });

  it('records a repeated message id once', async () => {
    await post(JSON.stringify(message));
    await post(JSON.stringify(message));
    const all = await sent();
    expect(all).toHaveLength(1);
    expect(all[0]?.attempts).toBe(2);
  });

  it('escapes message content on the page', async () => {
    const html = await (await fetch(`${base}/`)).text();
    expect(html).not.toContain('<script>');
    expect(html).toContain('&#60;script&#62;');
  });
});

// Smoke test through nginx. Usage: pnpm smoke (the compose stack must be up).
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const envFile = Object.fromEntries(
  readFileSync('.env', 'utf8')
    .split('\n')
    .filter((line) => /^[A-Z_0-9]+=/.test(line))
    .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
);
const base = `http://localhost:${envFile.NGINX_HOST_PORT ?? '8080'}`;

const expect = (condition, message) => {
  if (!condition) throw new Error(`smoke: ${message}`);
  console.log(`ok  ${message}`);
};

const services = execFileSync('docker', ['compose', 'ps', '--format', 'json'], { encoding: 'utf8' })
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line));
const count = (name) => services.filter((s) => s.Service === name && s.Health === 'healthy').length;

for (const name of ['postgres', 'redis', 'minio', 'rates', 'push', 'nginx']) {
  expect(count(name) === 1, `${name} is healthy`);
}
expect(count('api') === Number(envFile.API_REPLICAS ?? 2), 'both api copies are healthy');
expect(count('worker') === Number(envFile.WORKER_REPLICAS ?? 1), 'worker is healthy');

const call = async (method, path, body, token) => {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return { status: response.status, body: text.startsWith('{') ? JSON.parse(text) : text };
};

const health = await fetch(`${base}/health`);
expect(
  health.status === 200 && (await health.json()).service === 'api',
  'api answers through nginx',
);

const login = await call('POST', '/auth/login', {
  email: 'anya@kitty.dev',
  password: 'Kitty-demo-2026!',
  deviceId: randomUUID(),
  platform: 'android',
});
expect(login.status === 200, 'the seeded user can sign in');
const token = login.body.tokens.accessToken;
const groups = await call('GET', '/groups', undefined, token);
expect(groups.body.groups.length >= 3, 'the seeded groups are listed');
expect((await call('GET', '/docs/')).status === 200, 'Swagger is served on /docs');

// Sync and realtime through nginx. The socket speaks the Socket.IO protocol directly, so
// the smoke test needs no installed packages.
const socket = new WebSocket(`${base.replace('http', 'ws')}/socket.io/?EIO=4&transport=websocket`);
const frames = [];
socket.addEventListener('message', ({ data }) => frames.push(String(data)));
const frame = async (prefix) => {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const found = frames.find((f) => f.startsWith(prefix));
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`smoke: no socket frame ${prefix}`);
};
await frame('0');
socket.send(`40${JSON.stringify({ token })}`);
await frame('40');
expect(true, 'an authenticated websocket connects through nginx');

const groupId = randomUUID();
const userId = (await call('GET', '/me', undefined, token)).body.id;
const deviceId = randomUUID();
const send = async (mutation) => {
  const reply = await call('POST', '/sync/push', { deviceId, mutations: [mutation] }, token);
  return reply.status === 200 && reply.body.results.every((r) => r.status === 'applied');
};
expect(
  await send({
    id: randomUUID(),
    groupId,
    type: 'group.create',
    name: 'Smoke',
    baseCurrency: 'UAH',
  }),
  'a group is created through sync',
);
await frame('42["access.changed"');
expect(
  await send({
    id: randomUUID(),
    groupId,
    type: 'expense.create',
    expenseId: randomUUID(),
    data: {
      title: 'Smoke',
      category: 'food',
      date: '2026-03-10',
      money: { amountMinor: 100, currency: 'UAH' },
      payers: [{ userId, amountMinor: 100 }],
      split: { mode: 'equal', participants: [{ userId }] },
      receiptId: null,
      note: '',
    },
  }),
  'an expense is pushed',
);
await frame('42["group.changed"');
expect(true, 'the change is announced on the socket');
const pull = await call('POST', '/sync/pull', { cursors: {} }, token);
expect(
  pull.body.expenses.some((e) => e.groupId === groupId),
  'the expense is pulled back',
);
socket.close();

// Receipts: a signed upload through nginx, verified by the worker, read back by signed URL.
const receiptId = randomUUID();
const receipts = `/groups/${groupId}/receipts`;
const signed = (await call('POST', receipts, { id: receiptId }, token)).body;
const photo = Buffer.from(
  '/9j/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/9oACAEBAAA/AH//2Q==',
  'base64',
);
const form = new FormData();
for (const [key, value] of Object.entries(signed.fields)) form.append(key, value);
form.append('file', new Blob([photo], { type: 'image/jpeg' }));
const uploaded = await fetch(signed.url, { method: 'POST', body: form });
expect(uploaded.status === 204, 'a photo uploads through nginx');
await call('POST', `${receipts}/${receiptId}/uploaded`, undefined, token);
let link;
for (let attempt = 0; attempt < 100 && link?.status !== 200; attempt += 1) {
  await new Promise((resolve) => setTimeout(resolve, 200));
  link = await call('GET', `${receipts}/${receiptId}/url`, undefined, token);
}
expect(link.status === 200, 'the worker verifies it');
expect((await fetch(link.body.url)).status === 200, 'the signed link serves the photo');
expect((await fetch(link.body.url.split('?')[0])).status === 403, 'the bucket is private');

// nginx's own refusals use the shared error shape, like everything the api sends.
const huge = await fetch(`${base}/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ pad: 'x'.repeat(2 * 1024 * 1024) }),
});
const hugeBody = await huge.text();
expect(
  huge.status === 413 && JSON.parse(hugeBody).error.code === 'PAYLOAD_TOO_LARGE',
  'nginx answers an oversized body with a JSON error',
);

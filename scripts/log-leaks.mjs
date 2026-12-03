// Drives sign-up, sign-in, refresh, a socket and logout through nginx, then searches every
// server container's log for the secrets used. Usage: pnpm leaks (the stack must be up).
import { randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const env = Object.fromEntries(
  readFileSync('.env', 'utf8')
    .split('\n')
    .filter((line) => /^[A-Z_0-9]+=/.test(line))
    .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
);
const base = `http://localhost:${env.NGINX_HOST_PORT ?? '8080'}`;
const since = new Date(Date.now() - 1000).toISOString();

const call = async (path, body, token) => {
  const response = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: text.startsWith('{') ? JSON.parse(text) : text };
};
const expect = (condition, message) => {
  if (!condition) throw new Error(`log-leaks: ${message}`);
  console.log(`ok  ${message}`);
};

const password = `Leak-${randomBytes(12).toString('hex')}`;
const wrong = `Wrong-${randomBytes(12).toString('hex')}`;
const email = `leak-${randomUUID()}@kitty.dev`;
const device = { deviceId: randomUUID(), platform: 'android' };

const registered = await call('/auth/register', {
  email,
  password,
  displayName: 'Leak probe',
  ...device,
});
expect(registered.status < 300, 'registered');
expect((await call('/auth/login', { email, password: wrong, ...device })).status === 401, '401');
const login = await call('/auth/login', { email, password, ...device });
const first = login.body.tokens;
const refreshed = await call('/auth/refresh', {
  refreshToken: first.refreshToken,
  deviceId: device.deviceId,
});
const second = refreshed.body.tokens ?? refreshed.body;
expect(Boolean(second.refreshToken), 'refreshed');

const socket = new WebSocket(`${base.replace('http', 'ws')}/socket.io/?EIO=4&transport=websocket`);
await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('log-leaks: no socket reply')), 5000);
  socket.addEventListener('message', ({ data }) => {
    if (String(data).startsWith('0')) {
      socket.send(`40${JSON.stringify({ token: second.accessToken })}`);
    } else if (String(data).startsWith('40')) {
      clearTimeout(timer);
      resolve();
    }
  });
});
socket.close();
// A body that fails validation, and a forged token: both take error paths that might log input.
await call('/auth/login', { email, password, ...device, extra: true });
await call('/sync/pull', { cursors: {} }, `${second.accessToken}x`);
await call('/auth/logout', { refreshToken: second.refreshToken }, second.accessToken);

const logs = execFileSync(
  'docker',
  ['compose', 'logs', '--no-color', '--since', since, 'api', 'worker', 'nginx'],
  { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
);
// Positive control: without it an empty or unreadable log would pass.
expect(logs.includes('/auth/register'), 'the logs of these requests were captured');

const secrets = {
  password,
  'wrong password': wrong,
  'first access token': first.accessToken,
  'first refresh token': first.refreshToken,
  'second access token': second.accessToken,
  'second refresh token': second.refreshToken,
  'token signature': second.accessToken.split('.')[2],
};
for (const [name, value] of Object.entries(secrets)) {
  expect(!logs.includes(value), `no ${name} in api, worker or nginx logs`);
}

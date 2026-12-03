// Real worker processes: kill -9 in the middle of a send, and losing all of Redis.
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, request, type Server } from 'node:http';
import { resolve } from 'node:path';
import { loadRootEnv } from '@kitty/db/testing/temp-db';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createGroup, join } from '../../api/test/attacker/client';
import { createWorld, listen, type World } from './world';

let world: World;
let proxy: Server;
let proxyUrl = '';
let hang = false;
let hanging = 0;
const processes: ChildProcess[] = [];

/** Delivers to the real stub, then (when asked) never answers: the sender is left waiting. */
const front = (target: () => string): Server =>
  createServer((req, res) => {
    const url = new URL(req.url ?? '/', target());
    const forward = request(url, { method: req.method, headers: req.headers }, (answer) => {
      if (hang) {
        hanging += 1;
        answer.resume();
        return;
      }
      res.writeHead(answer.statusCode ?? 500, answer.headers);
      answer.pipe(res);
    });
    req.pipe(forward);
  });

beforeAll(async () => {
  loadRootEnv();
  // A Redis database of its own, so flushing it cannot disturb other test files.
  const redis = new URL(process.env.REDIS_URL ?? '');
  redis.pathname = '/10';
  world = await createWorld({ REDIS_URL: redis.toString() });
  proxy = front(() => world.pushUrl);
  proxyUrl = await listen(proxy);
});
afterEach(() => {
  for (const child of processes.splice(0)) child.kill('SIGKILL');
});
afterAll(async () => {
  proxy.close();
  proxy.closeAllConnections();
  await world.close();
});

const startWorker = (extra: Record<string, string> = {}): ChildProcess => {
  const child = spawn(process.execPath, [resolve(__dirname, '../dist/main.js')], {
    env: {
      PATH: process.env.PATH,
      ...world.workerEnv({
        PUSH_URL: proxyUrl,
        PUSH_GROUP_WINDOW_MS: '300',
        RECONCILE_INTERVAL_MS: '100',
        HEARTBEAT_FILE: `/tmp/kitty-worker-test-${process.pid}`,
        ...extra,
      }),
    },
    stdio: 'inherit',
  });
  processes.push(child);
  return child;
};
const setup = async () => {
  const anya = await world.phone('Anya');
  const boris = await world.phone('Boris');
  const groupId = await createGroup(anya);
  await join(groupId, anya, boris);
  return { anya, boris, groupId };
};
const until = <T>(read: () => Promise<T> | T) => expect.poll(read, { timeout: 30_000 });
const batches = (groupId: string) => world.api.core.db.pushBatch.findMany({ where: { groupId } });

describe('worker processes', () => {
  it('delivers once when a worker is killed between the provider and the database', async () => {
    const { anya, boris, groupId } = await setup();
    hang = true;
    const victim = startWorker();
    await world.spend(anya, groupId, [anya, boris]);
    await until(() => hanging).toBeGreaterThan(0);
    victim.kill('SIGKILL');
    hang = false;
    expect(await batches(groupId)).toMatchObject([{ status: 'sending' }]);
    startWorker();
    await until(async () => (await batches(groupId))[0]?.status).toBe('sent');
    const pushes = await world.sent(boris.pushToken);
    expect(pushes).toHaveLength(1);
    expect(pushes[0]?.attempts).toBe(2);
  });

  it('rebuilds the work from Postgres after FLUSHALL, with two workers', async () => {
    const { anya, boris, groupId } = await setup();
    await world.spend(anya, groupId, [anya, boris]);
    await world.api.core.redis.flushdb();
    startWorker();
    startWorker();
    await until(async () => (await batches(groupId))[0]?.status).toBe('sent');
    // Flush again while the workers run: they keep going.
    await world.api.core.redis.flushdb();
    await world.spend(anya, groupId, [anya, boris]);
    await until(async () =>
      (await batches(groupId)).filter((b) => b.status === 'sent'),
    ).toHaveLength(2);
    const pushes = await world.sent(boris.pushToken);
    expect(pushes.map((p) => p.attempts)).toEqual([1, 1]);
  });
});

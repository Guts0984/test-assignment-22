// Two api copies sharing Redis and Postgres; real Socket.IO clients.
import { createTempDb } from '@kitty/db/testing/temp-db';
import { io, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createGroup, join, register, type Account } from '../attacker/client';
import { createMutation, expenseData } from '../attacker/device';
import { assertMoney } from '../attacker/money';
import { startApi, type TestApi } from '../attacker/server';

let temp: Awaited<ReturnType<typeof createTempDb>>;
let a: TestApi;
let b: TestApi;
const sockets: Socket[] = [];

beforeAll(async () => {
  temp = await createTempDb();
  const prefix = { RL_KEY_PREFIX: `rt-${Date.now()}` };
  a = await startApi(prefix, { databaseUrl: temp.url });
  b = await startApi(prefix, { databaseUrl: temp.url });
});
afterAll(async () => {
  sockets.forEach((s) => s.disconnect());
  await a.stop();
  await b.stop();
  await temp.drop();
});

const open = (api: TestApi, auth: object) => {
  const socket = io(`http://127.0.0.1:${api.port}`, {
    transports: ['websocket'],
    auth,
    reconnection: false,
  });
  sockets.push(socket);
  const events: { name: string; payload: { groupId?: string } }[] = [];
  socket.onAny((name: string, payload: { groupId?: string }) => events.push({ name, payload }));
  const ready = new Promise<string>((resolve) => {
    socket.once('connect', () => resolve('connected'));
    socket.once('connect_error', (error) => resolve(error.message));
  });
  return { socket, events, ready };
};
const changes = (client: ReturnType<typeof open>, groupId: string) =>
  client.events.filter((e) => e.name === 'group.changed' && e.payload.groupId === groupId);
const until = (check: () => boolean) =>
  expect.poll(check, { timeout: 2_000, interval: 20 }).toBe(true);
const spend = (who: Account, groupId: string, participants: string[]) =>
  who.http.post('/sync/push', {
    body: {
      deviceId: who.deviceId,
      mutations: [createMutation(groupId, expenseData(who.userId, participants))],
    },
  });

describe('realtime', () => {
  it('rejects a socket without a valid token', async () => {
    const user = await register(a.port);
    const forged = `${user.accessToken.slice(0, -4)}AAAA`;
    for (const auth of [{}, { token: 'nope' }, { token: forged }, { token: 42 }]) {
      expect(await open(a, auth).ready).toBe('UNAUTHORIZED');
    }
  });

  it('delivers across copies within 2 s, only to members, and stops on removal', async () => {
    const owner = await register(a.port, 'Owner');
    const member = await register(a.port, 'Member');
    const stranger = await register(a.port, 'Stranger');
    const groupId = await createGroup(owner);
    await join(groupId, owner, member);

    const listener = open(a, { token: member.accessToken });
    const spy = open(a, { token: stranger.accessToken, rooms: [`group:${groupId}`] });
    expect(await listener.ready).toBe('connected');
    expect(await spy.ready).toBe('connected');
    for (const event of ['join', 'subscribe']) spy.socket.emit(event, `group:${groupId}`);

    // Written through copy B, received on copy A.
    const ownerOnB = { ...owner, http: client({ port: b.port, token: owner.accessToken }) };
    await spend(ownerOnB, groupId, [owner.userId, member.userId]);
    await until(() => changes(listener, groupId).length === 1);
    expect(spy.events).toEqual([]);

    // Change on one phone to data on the other: announcement plus pull, 20 times.
    for (let round = 2; round <= 21; round += 1) {
      const started = performance.now();
      await spend(ownerOnB, groupId, [owner.userId, member.userId]);
      await until(() => changes(listener, groupId).length === round);
      const pulled = await member.http.post('/sync/pull', { body: { cursors: {} } });
      expect(pulled.body.expenses).toHaveLength(round);
      expect(performance.now() - started).toBeLessThan(2_000);
    }

    expect((await ownerOnB.http.del(`/groups/${groupId}/members/${member.userId}`)).status).toBe(
      204,
    );
    await until(() => listener.events.some((e) => e.name === 'access.changed'));
    const seen = changes(listener, groupId).length;
    const witness = open(a, { token: owner.accessToken });
    await witness.ready;
    await spend(ownerOnB, groupId, [owner.userId]);
    // The witness proves the event was published before we check the removed member.
    await until(() => changes(witness, groupId).length === 1);
    expect(changes(listener, groupId)).toHaveLength(seen);
    await assertMoney(a.core.db, groupId);
  });
});

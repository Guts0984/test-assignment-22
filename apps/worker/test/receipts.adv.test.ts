// Uploads that bypass the app, other people's receipts, and what is left in the bucket.
import { randomUUID } from 'node:crypto';
import { uploadKey, verifiedKey } from '@kitty/db/storage';
import { SEED_JPEG } from '@kitty/db/seed/data';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createGroup, join, register, type Account } from '../../api/test/attacker/client';
import { createMutation, expenseData } from '../../api/test/attacker/device';
import type { Context } from '../src/infra/context';
import { processCleanup } from '../src/modules/cleanup/process';
import { processReceipts } from '../src/modules/receipts/process';
import { createWorld, type World } from './world';

let world: World;
let worker: Context;

beforeAll(async () => {
  world = await createWorld();
  worker = world.worker();
});
afterAll(async () => {
  await world.api.core.storage.remove((await world.api.core.storage.list()).map((o) => o.key));
  await world.close();
});

const segment = (marker: number, text: string) => {
  const body = Buffer.from(text, 'latin1');
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
};
const tainted = Buffer.concat([
  SEED_JPEG.subarray(0, 2),
  segment(0xe1, 'Exif\0\0GPSLatitude=50.45'),
  segment(0xed, 'Photoshop 3.0 owner'),
  segment(0xfe, 'secret comment'),
  SEED_JPEG.subarray(2),
  Buffer.from('trailing GPSLongitude=30.52'),
]);

const setup = async () => {
  const owner = await register(world.api.port, 'Owner');
  const groupId = await createGroup(owner);
  return { owner, groupId };
};
const presign = (who: Account, groupId: string, id: string) =>
  who.http.post(`/groups/${groupId}/receipts`, { body: { id } });
type Signed = { url: string; fields: Record<string, string> };
const post = async (
  signed: Signed,
  bytes: Buffer,
  fields: Record<string, string> = {},
): Promise<number> => {
  const form = new FormData();
  for (const [k, v] of Object.entries({ ...signed.fields, ...fields })) form.append(k, v);
  form.append('file', new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' }));
  return (await fetch(signed.url, { method: 'POST', body: form })).status;
};
const upload = async (who: Account, groupId: string, bytes: Buffer) => {
  const id = randomUUID();
  const signed = (await presign(who, groupId, id)).body as Signed;
  const status = await post(signed, bytes);
  return { id, signed, status };
};
const link = (who: Account, groupId: string, id: string) =>
  who.http.get(`/groups/${groupId}/receipts/${id}/url`);
const stored = async () => (await world.api.core.storage.list()).map((o) => o.key);
const attach = (who: Account, groupId: string, receiptId: string) => {
  const mutation = createMutation(groupId, {
    ...expenseData(who.userId, [who.userId]),
    receiptId,
  });
  return who.http.post('/sync/push', {
    body: { deviceId: who.deviceId, mutations: [mutation] },
  });
};

describe('what gets stored', () => {
  it('serves only cleaned bytes, without EXIF, GPS or anything appended', async () => {
    const { owner, groupId } = await setup();
    const { id, status } = await upload(owner, groupId, tainted);
    expect(status).toBe(204);
    expect((await link(owner, groupId, id)).body.error.code).toBe('RECEIPT_NOT_READY');
    await owner.http.post(`/groups/${groupId}/receipts/${id}/uploaded`);
    await Promise.all([processReceipts(worker), processReceipts(worker)]);
    const { url } = (await link(owner, groupId, id)).body as { url: string };
    const served = Buffer.from(await (await fetch(url)).arrayBuffer());
    expect(served).toEqual(SEED_JPEG);
    expect(served.toString('latin1')).not.toMatch(/Exif|GPS|Photoshop|secret/);
    expect(await stored()).not.toContain(uploadKey(groupId, id));
    // The upload link still works for a while, but cannot replace the verified copy.
    const reused = (await presign(owner, groupId, id)).body as Signed;
    await post(reused, tainted);
    await processReceipts(worker);
    expect(await world.api.core.storage.get(verifiedKey(groupId, id))).toEqual(SEED_JPEG);
    expect(await world.api.core.db.receipt.count({ where: { groupId } })).toBe(1);
  });

  it.each([
    ['text', Buffer.from('<script>alert(1)</script>')],
    ['png', Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')],
    ['truncated jpeg', SEED_JPEG.subarray(0, 100)],
  ])('rejects and deletes a %s named as a JPEG', async (_name, bytes) => {
    const { owner, groupId } = await setup();
    const { id } = await upload(owner, groupId, bytes);
    await processReceipts(worker);
    expect((await link(owner, groupId, id)).body.error.code).toBe('RECEIPT_INVALID');
    expect(await stored()).not.toContain(uploadKey(groupId, id));
    expect(await stored()).not.toContain(verifiedKey(groupId, id));
  });

  it('refuses an oversized file, another key and another content type', async () => {
    const { owner, groupId } = await setup();
    const big = Buffer.concat([SEED_JPEG, Buffer.alloc(409_601)]);
    const first = await upload(owner, groupId, big);
    expect(first.status).toBe(400);
    const elsewhere = `receipts/${groupId}/${first.id}.jpg`;
    expect(await post(first.signed, SEED_JPEG, { key: elsewhere })).toBe(403);
    expect(await post(first.signed, SEED_JPEG, { 'Content-Type': 'text/html' })).toBe(403);
    expect(await stored()).not.toContain(elsewhere);
    expect(await stored()).not.toContain(uploadKey(groupId, first.id));
  });
});

describe('who may read', () => {
  it("refuses another group's receipt by id, by URL and through sync", async () => {
    const mine = await setup();
    const { id } = await upload(mine.owner, mine.groupId, SEED_JPEG);
    await processReceipts(worker);
    const thief = await register(world.api.port, 'Thief');
    const own = await createGroup(thief);
    expect((await link(thief, mine.groupId, id)).status).toBe(404);
    expect((await link(thief, own, id)).body.error.code).toBe('RECEIPT_NOT_FOUND');
    expect((await presign(thief, own, id)).body.error.code).toBe('ID_CONFLICT');
    expect((await attach(thief, own, id)).body.results[0].code).toBe('RECEIPT_NOT_FOUND');
    const base = `${world.api.core.env.S3_ENDPOINT}/${world.api.core.env.S3_BUCKET}`;
    expect((await fetch(`${base}/${verifiedKey(mine.groupId, id)}`)).status).toBe(403);
    expect((await fetch(`${base}?list-type=2`)).status).toBe(403);
  });

  it('issues no links to a removed member', async () => {
    const { owner, groupId } = await setup();
    const member = await register(world.api.port, 'Member');
    await join(groupId, owner, member);
    const { id } = await upload(member, groupId, SEED_JPEG);
    await processReceipts(worker);
    await owner.http.del(`/groups/${groupId}/members/${member.userId}`);
    expect((await link(member, groupId, id)).body.error.code).toBe('GROUP_ACCESS_REVOKED');
    expect((await presign(member, groupId, randomUUID())).status).toBe(403);
  });
});

describe('leftovers', () => {
  it('sweeps uploads nothing refers to, and keeps attached ones', async () => {
    const { owner, groupId } = await setup();
    const kept = await upload(owner, groupId, SEED_JPEG);
    const orphan = await upload(owner, groupId, SEED_JPEG);
    await processReceipts(worker);
    const abandoned = await upload(owner, groupId, SEED_JPEG);
    expect((await attach(owner, groupId, kept.id)).body.results[0].status).toBe('applied');
    await processCleanup(worker);
    expect(await stored()).toContain(verifiedKey(groupId, orphan.id));
    world.api.clock.advance(25 * 3_600_000);
    await processCleanup(worker);
    const left = (await stored()).filter((key) => key.includes(groupId));
    expect(left).toEqual([verifiedKey(groupId, kept.id)]);
    expect(
      (await world.api.core.db.receipt.findMany({ where: { groupId } })).map((r) => r.id),
    ).toEqual([kept.id]);
    expect(abandoned.status).toBe(204);
  });
});

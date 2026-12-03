import { randomUUID } from 'node:crypto';
import { RequestMethod } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuthController } from '../../src/modules/auth/auth.controller';
import { DevicesController } from '../../src/modules/devices/devices.controller';
import { ExpensesController } from '../../src/modules/expenses/expenses.controller';
import { ReceiptsController } from '../../src/modules/receipts/receipts.controller';
import { SyncController } from '../../src/modules/sync/sync.controller';
import { GroupsController } from '../../src/modules/groups/groups.controller';
import { InvitesController } from '../../src/modules/invites/invites.controller';
import { client, createGroup, join, register, type Account } from '../attacker/client';
import { routesOf, type Route } from '../attacker/routes';
import { startApi, type TestApi } from '../attacker/server';

let api: TestApi;
let owner: Account;
let member: Account;
let stranger: Account;
let groupId = '';

beforeAll(async () => {
  api = await startApi();
  owner = await register(api.port, 'Owner');
  member = await register(api.port, 'Member');
  stranger = await register(api.port, 'Stranger');
  groupId = await createGroup(owner);
  await join(groupId, owner, member);
});
afterAll(async () => {
  await api.stop();
});

const PUBLIC = new Set([
  'POST /auth/register',
  'POST /auth/login',
  'POST /auth/refresh',
  'POST /auth/logout',
]);

const routes: Route[] = [
  AuthController,
  DevicesController,
  GroupsController,
  InvitesController,
  SyncController,
  ExpensesController,
  ReceiptsController,
].flatMap(routesOf);

const fill = (path: string) =>
  path
    .replace(':groupId', groupId)
    .replace(':userId', member.userId)
    .replace(':expenseId', randomUUID())
    .replace(':receiptId', randomUUID())
    .replace(':code', 'x'.repeat(43));

describe('route sweep', () => {
  it('finds the routes', () => {
    expect(routes.length).toBeGreaterThanOrEqual(12);
    expect(routes.some((r) => r.method === RequestMethod.DELETE)).toBe(true);
  });

  it('answers 401 without a token on every protected route', async () => {
    for (const route of routes) {
      if (PUBLIC.has(`${route.verb} ${route.path}`)) continue;
      const reply = await client({ port: api.port }).send(route.verb, fill(route.path));
      expect(`${route.verb} ${route.path} ${reply.status}`).toBe(`${route.verb} ${route.path} 401`);
      expect(reply.body.error.code).toBe('UNAUTHORIZED');
    }
  });

  it('refuses a stranger on every group route without confirming the group exists', async () => {
    const scoped = routes.filter((r) => r.path.includes(':groupId'));
    expect(scoped.length).toBeGreaterThanOrEqual(4);
    for (const route of scoped) {
      const reply = await stranger.http.send(route.verb, fill(route.path));
      expect(`${route.verb} ${route.path} ${reply.status}`).toBe(`${route.verb} ${route.path} 404`);
      expect(reply.text).not.toContain('Trip');
    }
    const missing = await stranger.http.get(`/groups/${randomUUID()}`);
    const foreign = await stranger.http.get(`/groups/${groupId}`);
    expect({ ...foreign.body.error, requestId: '' }).toEqual({
      ...missing.body.error,
      requestId: '',
    });
    // Nothing was changed by the attempts.
    expect(await api.core.db.groupMember.count({ where: { groupId, removedAt: null } })).toBe(2);
    expect(await api.core.db.invite.count({ where: { groupId, revokedAt: null } })).toBe(1);
  });
});

describe('membership', () => {
  it('lets only the owner remove others, and never the owner', async () => {
    const third = await register(api.port, 'Third');
    await join(groupId, owner, third);
    const byMember = await member.http.del(`/groups/${groupId}/members/${third.userId}`);
    expect(byMember.body.error.code).toBe('OWNER_REQUIRED');
    const ownerLeaves = await owner.http.del(`/groups/${groupId}/members/${owner.userId}`);
    expect(ownerLeaves.body.error.code).toBe('OWNER_CANNOT_LEAVE');
    expect((await third.http.del(`/groups/${groupId}/members/${third.userId}`)).status).toBe(204);
  });

  it('cuts a removed member off at once, including old invite links', async () => {
    const victim = await register(api.port, 'Removed');
    const oldLink = await join(groupId, owner, victim);
    expect((await victim.http.get(`/groups/${groupId}`)).status).toBe(200);
    expect((await owner.http.del(`/groups/${groupId}/members/${victim.userId}`)).status).toBe(204);

    const after = await victim.http.get(`/groups/${groupId}`);
    expect(after.status).toBe(403);
    expect(after.body.error.code).toBe('GROUP_ACCESS_REVOKED');
    expect((await victim.http.post(`/groups/${groupId}/invites`)).status).toBe(403);
    const back = await victim.http.post(`/invites/${oldLink}/accept`);
    expect(back.body.error.code).toBe('INVITE_INVALID');
    const list = await victim.http.get('/groups');
    expect(list.body.groups).toEqual([]);

    // A link created after the removal is a deliberate re-invitation.
    api.clock.advance(1000);
    await join(groupId, owner, victim);
    expect((await victim.http.get(`/groups/${groupId}`)).status).toBe(200);
  });

  it('refuses revoked, expired, unknown and malformed invites the same way', async () => {
    const guest = await register(api.port, 'Guest');
    const group = await createGroup(owner);
    const revoked = (await owner.http.post(`/groups/${group}/invites`)).body.code as string;
    await owner.http.del(`/groups/${group}/invites`);
    const expired = (await owner.http.post(`/groups/${group}/invites`)).body.code as string;
    api.clock.advance((api.core.env.INVITE_TTL_DAYS * 86_400 + 1) * 1000);
    const fresh = await register(api.port, 'Late');
    for (const code of [revoked, expired, 'z'.repeat(43), "' OR 1=1 --", '%00']) {
      const reply = await fresh.http.post(`/invites/${encodeURIComponent(code)}/accept`);
      expect(reply.status).toBe(404);
      expect(reply.body.error.code).toBe('INVITE_INVALID');
    }
    expect(await api.core.db.groupMember.count({ where: { groupId: group } })).toBe(1);
    expect(guest.userId).toBeTruthy();
  });

  it('will not let another account take over a group id', async () => {
    // Fresh session: earlier tests moved the clock past the access token lifetime.
    const attacker = await register(api.port, 'Attacker');
    const reply = await attacker.http.post('/groups', {
      body: { id: groupId, name: 'Mine now', baseCurrency: 'USD' },
    });
    expect(reply.body.error.code).toBe('ID_CONFLICT');
    const group = await api.core.db.group.findUnique({ where: { id: groupId } });
    expect(group).toMatchObject({ name: 'Trip', ownerId: owner.userId });
  });
});

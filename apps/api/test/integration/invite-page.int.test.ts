import { errorResponseSchema } from '@kitty/shared/errors/codes';
import { z } from 'zod';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createGroup, register } from '../attacker/client';
import { startApi, type TestApi } from '../attacker/server';

let api: TestApi;
beforeAll(async () => {
  api = await startApi();
});
afterAll(async () => {
  await api.stop();
});

describe('invite link', () => {
  it('serves a fallback page that opens the app, and previews and joins', async () => {
    const owner = await register(api.port, 'Anya');
    const guest = await register(api.port, 'Ben');
    const groupId = await createGroup(owner);
    const invite = (await owner.http.post(`/groups/${groupId}/invites`)).body;
    expect(invite.url).toBe(`http://localhost:8080/i/${invite.code}`);

    const page = await client({ port: api.port }).get(`/i/${invite.code}`);
    expect(page.status).toBe(200);
    expect(page.headers['content-type']).toContain('text/html');
    expect(page.text).toContain(`kitty://invite/${invite.code}`);
    expect(page.text).toContain('Install Kitty');

    const preview = await guest.http.get(`/invites/${invite.code}`);
    expect(preview.body).toMatchObject({ groupName: 'Trip', memberCount: 1, alreadyMember: false });
    expect((await guest.http.post(`/invites/${invite.code}/accept`)).status).toBe(200);
    const again = await guest.http.post(`/invites/${invite.code}/accept`);
    expect(again.body.members).toHaveLength(2);
    expect(await api.core.db.history.count({ where: { groupId, entityType: 'member' } })).toBe(2);
  });

  it('never reflects a hostile code into the page', async () => {
    const page = await client({ port: api.port }).get('/i/%3Cscript%3Ealert(1)%3C%2Fscript%3E');
    expect(page.status).toBe(200);
    expect(page.text).not.toContain('<script>alert');
    expect(page.text).toContain('not valid');
  });

  it('serves the app link verification files', async () => {
    const links = await client({ port: api.port }).get('/.well-known/assetlinks.json');
    expect(links.body[0].target.package_name).toBe('dev.kitty.app');
  });
});

describe('documentation', () => {
  it('serves Swagger and declares the shared error on every operation', async () => {
    expect((await client({ port: api.port }).get('/docs')).status).toBe(200);
    const spec = (await client({ port: api.port }).get('/docs/openapi.json')).body;
    const schema = z.object({
      paths: z.record(z.string(), z.record(z.string(), z.object({ responses: z.any() }))),
    });
    const operations = Object.values(schema.parse(spec).paths).flatMap((p) => Object.values(p));
    expect(operations.length).toBeGreaterThanOrEqual(13);
    for (const operation of operations) {
      for (const status of ['400', '401', '403', '404', '429', '500']) {
        expect(JSON.stringify(operation.responses[status])).toContain('ErrorResponse');
      }
    }
    expect(spec.components.schemas.ErrorResponse).toBeDefined();
    expect(errorResponseSchema).toBeDefined();
  });
});

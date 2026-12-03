import { signIn, signOut, flushPendingLogout } from '@/features/session';
import { createFakes } from '@/shared/testing/world';
import { createServices } from '../providers/create-services';
import { GROUP, ME, signedInPhone } from './seed';

const tokens = (n: number) => ({ accessToken: `access-${n}`, refreshToken: `refresh-${n}` });

describe('refresh', () => {
  it('rotates once for many parallel requests', async () => {
    const { services, fakes } = await signedInPhone();
    let rotations = 0;
    fakes.state.server = ({ path }) =>
      path === '/auth/refresh'
        ? { status: 200, body: { tokens: tokens((rotations += 1)) } }
        : { status: 200, body: {} };
    const results = await Promise.all(Array.from({ length: 5 }, () => services.session.refresh()));
    expect(results).toEqual(Array(5).fill('ok'));
    expect(rotations).toBe(1);
    expect(fakes.secrets.get('refreshToken')).toBe('refresh-1');
  });

  it('stays signed in when offline or when the server is busy', async () => {
    const { services, fakes } = await signedInPhone();
    expect(await services.session.refresh()).toBe('offline');
    fakes.state.server = () => ({ status: 429, body: {} });
    expect(await services.session.refresh()).toBe('offline');
    expect(services.user.get()?.userId).toBe(ME);
  });

  it('wipes the phone when the server revokes the token', async () => {
    const { services, fakes } = await signedInPhone();
    fakes.state.server = () => ({ status: 401, body: {} });
    expect(await services.session.refresh()).toBe('revoked');
    await new Promise((resolve) => setImmediate(resolve));
    expect(services.user.get()).toBeUndefined();
    expect(await services.db.query('SELECT id FROM groups')).toEqual([]);
    expect(fakes.secrets.has('refreshToken')).toBe(false);
  });
});

describe('logout', () => {
  it('unregisters on the server while the local data still exists', async () => {
    const { services, fakes } = await signedInPhone();
    fakes.files.add(`${GROUP}/photo`);
    let heldAtLogout = false;
    fakes.state.server = ({ path }) => {
      if (path === '/auth/logout') heldAtLogout = fakes.secrets.has('refreshToken');
      return { status: 204 };
    };
    await signOut(services);
    expect(heldAtLogout).toBe(true);
    expect(fakes.secrets.has('refreshToken')).toBe(false);
    expect(fakes.secrets.has('pendingLogout')).toBe(false);
    expect(await services.db.query('SELECT * FROM meta')).toEqual([]);
    expect(fakes.files.size).toBe(0);
  });

  it('remembers an offline logout and finishes it on the next network', async () => {
    const { services, fakes } = await signedInPhone();
    await signOut(services);
    expect(services.user.get()).toBeUndefined();
    expect(fakes.secrets.has('pendingLogout')).toBe(true);
    // The server cannot be told yet: what the old account showed is cleared at once.
    expect(fakes.push.cleared).toBe(1);
    fakes.state.server = () => ({ status: 204 });
    await flushPendingLogout(services);
    expect(fakes.secrets.has('pendingLogout')).toBe(false);
    expect(fakes.requests.at(-1)?.body).toMatchObject({
      refreshToken: 'refresh-token-value-000000',
    });
  });
});

describe('sign in', () => {
  it('becomes a new device when another account still holds this one', async () => {
    const fakes = createFakes();
    const services = await createServices(fakes.platform);
    fakes.secrets.set('deviceId', '55555555-5555-4555-8555-555555555555');
    const sent: unknown[] = [];
    fakes.state.server = ({ path, body }) => {
      if (path !== '/auth/login') return { status: 204 };
      sent.push((body as { deviceId: string }).deviceId);
      return sent.length === 1
        ? {
            status: 409,
            body: { error: { code: 'DEVICE_IN_USE', message: 'in use', requestId: 'r' } },
          }
        : { status: 200, body: { user: { id: ME, displayName: 'Anya' }, tokens: tokens(8) } };
    };
    expect((await signIn(services, { email: 'a@b.dev', password: 'password1' })).ok).toBe(true);
    services.sync.stop();
    expect(sent).toHaveLength(2);
    expect(sent[1]).not.toBe(sent[0]);
    expect(fakes.secrets.get('deviceId')).toBe(sent[1]);
  });

  it('keeps tokens out of SQLite', async () => {
    const fakes = createFakes();
    const services = await createServices(fakes.platform);
    fakes.state.server = ({ path }) =>
      path === '/auth/login'
        ? { status: 200, body: { user: { id: ME, displayName: 'Anya' }, tokens: tokens(7) } }
        : { status: 204 };
    expect((await signIn(services, { email: 'a@b.dev', password: 'password1' })).ok).toBe(true);
    services.sync.stop();
    const tables = await services.db.query("SELECT name FROM sqlite_master WHERE type = 'table'");
    for (const { name } of tables) {
      const dump = JSON.stringify(await services.db.query(`SELECT * FROM ${String(name)}`));
      expect(dump).not.toMatch(/access-7|refresh-7|password1/);
    }
  });
});

// Sign in, sign up and sign out. Logout unregisters the device on the server before local
// data goes; offline it is remembered and finished later.
import { DATA_TABLES } from '@kitty/shared/sync/local/migrations';
import { setUser } from '@kitty/shared/sync/local/queries';
import { ok, type Result } from '@kitty/shared/result';
import { z } from 'zod';
import { call, type ApiFailure } from '@/shared/api/call';
import { authLogin, authLogout, authRegister, devicesUpdate } from '@/shared/api/generated/client';
import { logger } from '@/shared/lib/logger';
import { perf } from '@/shared/perf';
import type { Services, User } from '@/shared/model/services';

const sessionSchema = z.object({
  user: z.object({ id: z.string(), displayName: z.string() }),
  tokens: z.object({ accessToken: z.string(), refreshToken: z.string() }),
});

const ensureSecret = async (services: Services, key: 'deviceId' | 'pushToken'): Promise<string> => {
  const existing = await services.secrets.get(key);
  if (existing) return existing;
  const created = services.newId();
  await services.secrets.set(key, created);
  return created;
};

export const readStoredUser = async (services: Services): Promise<User | undefined> => {
  if (!(await services.secrets.get('refreshToken'))) return undefined;
  const rows = await services.db.query(
    "SELECT key, value FROM meta WHERE key IN ('user_id', 'display_name')",
  );
  const meta = new Map(rows.map((r) => [String(r.key), String(r.value)]));
  const userId = meta.get('user_id');
  return userId ? { userId, displayName: meta.get('display_name') ?? '' } : undefined;
};

/** Removes everything that belongs to the signed-in person. */
export const wipeLocal = async (services: Services): Promise<void> => {
  services.sync.stop();
  services.session.clear();
  services.user.set(undefined);
  await services.secrets.remove('refreshToken');
  await services.db.transaction(async (tx) => {
    for (const table of DATA_TABLES) await tx.run(`DELETE FROM ${table}`);
    await tx.run('DELETE FROM meta');
  });
  await services.files.removeAll();
  await services.push.clearShown().catch((error: unknown) => {
    logger.warn('clearing notifications failed', { reason: String(error) });
  });
};

export const flushPendingLogout = async (services: Services): Promise<void> => {
  const pending = await services.secrets.get('pendingLogout');
  if (!pending) return;
  const body = z
    .object({ refreshToken: z.string(), deviceId: z.string() })
    .parse(JSON.parse(pending));
  const reply = await call(() => authLogout(body));
  if (reply.ok || reply.error.status === 401 || reply.error.status === 400) {
    await services.secrets.remove('pendingLogout');
  }
};

export const registerPush = async (services: Services): Promise<void> => {
  const pushToken = await ensureSecret(services, 'pushToken');
  await call(() => devicesUpdate({ pushToken, platform: services.platform }));
};

const start = async (services: Services, value: unknown): Promise<void> => {
  const { user, tokens } = sessionSchema.parse(value);
  const rows = await services.db.query("SELECT value FROM meta WHERE key = 'user_id'");
  if (rows[0] && rows[0].value !== user.id) await wipeLocal(services);
  await setUser(services.db, user.id);
  await services.db.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('display_name', ?)", [
    user.displayName,
  ]);
  await services.session.adopt(tokens);
  services.user.set({ userId: user.id, displayName: user.displayName });
  perf.start('first-sync');
  services.sync.start();
  void registerPush(services);
  void services.sync.request();
};

export type Credentials = { email: string; password: string; displayName?: string };

export const signIn = async (
  services: Services,
  input: Credentials,
): Promise<Result<void, ApiFailure>> => {
  await flushPendingLogout(services);
  const attempt = async () => {
    const device = {
      deviceId: await ensureSecret(services, 'deviceId'),
      platform: services.platform,
    };
    const { email, password, displayName } = input;
    return call(() =>
      displayName === undefined
        ? authLogin({ email, password, ...device })
        : authRegister({ email, password, displayName, ...device }),
    );
  };
  let reply = await attempt();
  if (!reply.ok && reply.error.code === 'DEVICE_IN_USE') {
    // Another account still holds this installation id (an iOS keychain survives a
    // reinstall): become a new device instead.
    await services.secrets.remove('deviceId');
    await services.secrets.remove('pushToken');
    reply = await attempt();
  }
  if (!reply.ok) return reply;
  await start(services, reply.value);
  return ok(undefined);
};

export const signOut = async (services: Services): Promise<void> => {
  const refreshToken = await services.secrets.get('refreshToken');
  const deviceId = await services.secrets.get('deviceId');
  services.sync.stop();
  if (refreshToken && deviceId) {
    // Remember first: if the app dies mid-request, the next launch finishes the logout.
    await services.secrets.set('pendingLogout', JSON.stringify({ refreshToken, deviceId }));
    await flushPendingLogout(services);
  }
  await wipeLocal(services);
};

export const errorText = (failure: ApiFailure): string => {
  const known: Record<string, string> = {
    NETWORK: 'No connection. Try again when you are online.',
    INVALID_CREDENTIALS: 'Wrong email or password.',
    EMAIL_TAKEN: 'This email is already registered.',
    RATE_LIMITED: 'Too many attempts. Wait a little.',
    VALIDATION_FAILED: 'Check the email and use at least 8 characters for the password.',
  };
  return known[failure.code] ?? 'Something went wrong. Try again.';
};

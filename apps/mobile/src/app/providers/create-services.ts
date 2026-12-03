// Composition root, free of native modules so tests can build the same thing.
import { migrate } from '@kitty/shared/sync/local/migrations';
import { configureHttp } from '@/shared/api/http';
import { call } from '@/shared/api/call';
import { authRefresh } from '@/shared/api/generated/client';
import { createSession } from '@/shared/api/session';
import type { AppDb } from '@/shared/db/port';
import type { SecretStore } from '@/shared/secure/store';
import { apiTransport, createSyncController } from '@/shared/sync/controller';
import {
  createUserStore,
  type BackgroundUpload,
  type Files,
  type PushRegistration,
  type Services,
} from '@/shared/model/services';
import { readStoredUser, wipeLocal } from '@/features/session';
import { processUploads } from '@/features/attach-receipt';
import { perf } from '@/shared/perf';

export type Platform = {
  readonly db: AppDb;
  readonly secrets: SecretStore;
  readonly uploads: BackgroundUpload;
  readonly files: Files;
  readonly push: PushRegistration;
  readonly now: () => Date;
  readonly newId: () => string;
  readonly platform: 'ios' | 'android';
  readonly apiUrl: string;
  readonly batchSize: number;
  readonly fetch?: typeof fetch;
};

export const createServices = async (deps: Platform): Promise<Services> => {
  await migrate(deps.db);
  const user = createUserStore();

  const session = createSession({
    store: deps.secrets,
    refresh: (refreshToken, deviceId) => call(() => authRefresh({ refreshToken, deviceId })),
    onRevoked: () => void wipeLocal(services),
  });

  const sync = createSyncController({
    engine: async () => {
      const deviceId = await deps.secrets.get('deviceId');
      if (!user.get() || !deviceId) return undefined;
      return {
        db: deps.db,
        now: deps.now,
        newId: deps.newId,
        transport: apiTransport,
        deviceId,
        batchSize: deps.batchSize,
      };
    },
    onSynced: async (revoked) => {
      perf.end('first-sync');
      for (const groupId of revoked) await deps.files.removeGroup(groupId);
      await processUploads(services);
    },
  });

  const services: Services = {
    db: deps.db,
    secrets: deps.secrets,
    session,
    sync,
    user,
    uploads: deps.uploads,
    files: deps.files,
    push: deps.push,
    now: deps.now,
    newId: deps.newId,
    platform: deps.platform,
  };

  configureHttp({
    baseUrl: deps.apiUrl,
    accessToken: async () => (user.get() ? session.accessToken() : session.current()),
    refresh: async () => (await session.refresh()) === 'ok',
    ...(deps.fetch ? { fetch: deps.fetch } : {}),
  });

  // Offline start: the stored person and their data are shown without any request.
  user.set(await readStoredUser(services));
  return services;
};

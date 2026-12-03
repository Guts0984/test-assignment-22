// The real app services over node:sqlite, an in-memory secure store and a scripted server.
// Only the operating system and the network are replaced.
import { DatabaseSync } from 'node:sqlite';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react-native';
import type { Row } from '@kitty/shared/sync/local/port';
import { createAppDb } from '@/shared/db/port';
import { ServicesProvider, type Services } from '@/shared/model/services';
import type { SecretKey } from '@/shared/secure/store';

export type Request = { path: string; body: unknown; token: string };
export type Answer = { status: number; body?: unknown };
export type Server = (request: Request) => Answer | 'offline';

export const memoryDb = () => {
  const sqlite = new DatabaseSync(':memory:');
  return createAppDb(async (sql, params) => sqlite.prepare(sql).all(...params) as unknown as Row[]);
};

export const createFakes = () => {
  const secrets = new Map<SecretKey, string>();
  const requests: Request[] = [];
  const files = new Set<string>();
  const uploads = new Map<string, 'pending' | 'succeeded' | 'failed'>();
  const push = { cleared: 0 };
  const state: { server: Server } = { server: () => 'offline' };
  let counter = 0;

  const fetchFake = async (url: string, init: RequestInit = {}): Promise<Response> => {
    const request: Request = {
      path: url.replace('http://server', ''),
      body: init.body ? JSON.parse(String(init.body)) : undefined,
      token: new Headers(init.headers).get('authorization') ?? '',
    };
    requests.push(request);
    const answer = state.server(request);
    if (answer === 'offline') throw new TypeError('Network request failed');
    return {
      status: answer.status,
      headers: new Headers(),
      text: async () => (answer.body === undefined ? '' : JSON.stringify(answer.body)),
    } as Response;
  };

  return {
    secrets,
    requests,
    files,
    uploads,
    push,
    state,
    platform: {
      db: memoryDb(),
      secrets: {
        get: async (key: SecretKey) => secrets.get(key) ?? null,
        set: async (key: SecretKey, value: string) => void secrets.set(key, value),
        remove: async (key: SecretKey) => void secrets.delete(key),
      },
      uploads: {
        enqueue: async (id: string) => void uploads.set(id, 'pending'),
        status: async (id: string) => uploads.get(id) ?? ('unknown' as const),
        cancel: async (id: string) => void uploads.delete(id),
      },
      files: {
        keepReceipt: async (_uri: string, groupId: string, id: string) => {
          files.add(`${groupId}/${id}`);
          return `${groupId}/${id}`;
        },
        remove: async (path: string) => void files.delete(path),
        removeGroup: async (groupId: string) =>
          [...files].filter((f) => f.startsWith(groupId)).forEach((f) => files.delete(f)),
        removeAll: async () => files.clear(),
      },
      push: { clearShown: async () => void (push.cleared += 1) },
      now: () => new Date('2026-03-10T12:00:00Z'),
      newId: () => `00000000-0000-7000-8000-${String(++counter).padStart(12, '0')}`,
      platform: 'android' as const,
      apiUrl: 'http://server',
      batchSize: 200,
      fetch: fetchFake as typeof fetch,
    },
  };
};

export const renderWith = (services: Services, node: ReactNode) => {
  const client = new QueryClient({
    defaultOptions: { queries: { networkMode: 'always', retry: false, gcTime: Infinity } },
  });
  services.db.subscribe(() => void client.invalidateQueries());
  return render(
    <QueryClientProvider client={client}>
      <ServicesProvider value={services}>{node}</ServicesProvider>
    </QueryClientProvider>,
  );
};

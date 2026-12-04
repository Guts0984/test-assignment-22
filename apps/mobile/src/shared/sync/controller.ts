// Runs the shared sync engine: one at a time, retrying with backoff while offline.
import {
  createSyncRunner,
  syncOnce,
  type EngineDeps,
  type Transport,
  type TransportError,
} from '@kitty/shared/sync/local/engine';
import { err, ok } from '@kitty/shared/result';
import { syncPull, syncPush } from '../api/generated/client';
import { call } from '../api/call';

const toTransportError = (status: number, code: string): TransportError => ({
  kind: status === 0 ? 'network' : status === 401 ? 'auth' : 'server',
  code,
});

export const apiTransport: Transport = {
  push: async (request) => {
    const reply = await call(() => syncPush(request as Parameters<typeof syncPush>[0]));
    return reply.ok ? ok(reply.value) : err(toTransportError(reply.error.status, reply.error.code));
  },
  pull: async (request) => {
    const reply = await call(() => syncPull(request));
    return reply.ok ? ok(reply.value) : err(toTransportError(reply.error.status, reply.error.code));
  },
};

export type SyncStatus = 'idle' | 'syncing' | 'offline' | 'error';

export const createSyncController = (deps: {
  engine: () => Promise<EngineDeps | undefined>;
  onSynced: (revoked: readonly string[]) => Promise<void>;
  retryMs?: readonly number[];
  refreshWaitMs?: number;
}) => {
  // The first retry is quick: right after the OS reports the network back, the first attempt can
  // still fail while the new network settles.
  const delays = deps.retryMs ?? [500, 2_000, 5_000, 15_000, 60_000];
  const listeners = new Set<() => void>();
  let status: SyncStatus = 'idle';
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let deferred: ReturnType<typeof setTimeout> | undefined;

  const set = (next: SyncStatus): void => {
    status = next;
    listeners.forEach((listener) => listener());
  };

  const run = createSyncRunner(async () => {
    const engine = await deps.engine();
    if (!engine) return ok({ pushed: 0, revoked: [] });
    set('syncing');
    return syncOnce(engine);
  });

  const request = async (): Promise<void> => {
    if (stopped) return;
    clearTimeout(timer);
    const result = await run().catch(() => err<TransportError>({ kind: 'server' }));
    if (result.ok) {
      failures = 0;
      set('idle');
      await deps.onSynced(result.value.revoked);
      return;
    }
    set(result.error.kind === 'network' ? 'offline' : 'error');
    const delay = delays[Math.min(failures, delays.length - 1)];
    failures += 1;
    if (!stopped) timer = setTimeout(() => void request(), delay);
  };

  const runDeferred = (): void => {
    if (deferred === undefined) return;
    clearTimeout(deferred);
    deferred = undefined;
    void request();
  };

  return {
    request,
    /**
     * A local write the screen is about to show: sync once the screen has read it again
     * (refreshed), so the sync's own SQL does not delay that read. The timer is the backstop.
     */
    requestAfterRefresh: (): void => {
      if (deferred === undefined) deferred = setTimeout(runDeferred, deps.refreshWaitMs ?? 1_000);
    },
    refreshed: runDeferred,
    /** The network is back: retry on the quick schedule again, starting now. */
    networkBack: (): Promise<void> => {
      failures = 0;
      return request();
    },
    status: (): SyncStatus => status,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    start: (): void => {
      stopped = false;
    },
    stop: (): void => {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(deferred);
      deferred = undefined;
      set('idle');
    },
  };
};
export type SyncController = ReturnType<typeof createSyncController>;

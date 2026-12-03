// Client sync engine core: push the outbox in batches, then pull "changes after cursor".
import { err, ok, type Result } from '../../result';
import {
  pullResponseSchema,
  pushResponseSchema,
  type PullRequest,
  type PushRequest,
} from '../protocol';
import { applySnapshot, purgeGroup, settleResults } from './apply';
import { int, text, type Deps } from './port';

export type TransportError = {
  readonly kind: 'network' | 'auth' | 'server';
  readonly code?: string;
};

export type Transport = {
  readonly push: (request: PushRequest) => Promise<Result<unknown, TransportError>>;
  readonly pull: (request: PullRequest) => Promise<Result<unknown, TransportError>>;
};

export type EngineDeps = Deps & {
  readonly transport: Transport;
  readonly deviceId: string;
  readonly batchSize: number;
};

export type SyncSummary = { readonly pushed: number; readonly revoked: readonly string[] };

const nextBatch = async ({ db, batchSize }: EngineDeps) =>
  db.query('SELECT id, mutation_json FROM outbox ORDER BY seq LIMIT ?', [batchSize]);

/** A row leaves the outbox only after the server answers for it; resending is always safe. */
export const pushOutbox = async (deps: EngineDeps): Promise<Result<number, TransportError>> => {
  let pushed = 0;
  for (;;) {
    const rows = await nextBatch(deps);
    if (rows.length === 0) return ok(pushed);
    await deps.db.run(
      `UPDATE outbox SET attempts = attempts + 1 WHERE id IN (${rows.map(() => '?').join(',')})`,
      rows.map((r) => text(r, 'id')),
    );
    const response = await deps.transport.push({
      deviceId: deps.deviceId,
      mutations: rows.map((r) => JSON.parse(text(r, 'mutation_json')) as unknown),
    });
    if (!response.ok) return response;
    const parsed = pushResponseSchema.safeParse(response.value);
    if (!parsed.success) return err({ kind: 'server', code: 'BAD_RESPONSE' });
    await deps.db.transaction(async (tx) => {
      // Server state first, so removing an outbox row never makes a change flicker away.
      await applySnapshot(tx, parsed.data.snapshot);
      await settleResults(tx, parsed.data.results, deps.now().toISOString());
    });
    pushed += parsed.data.results.length;
    const answered = new Set(parsed.data.results.map((r) => r.id));
    if (!rows.some((r) => answered.has(text(r, 'id')))) {
      return err({ kind: 'server', code: 'NO_PROGRESS' });
    }
  }
};

export const pullChanges = async (
  deps: EngineDeps,
): Promise<Result<readonly string[], TransportError>> => {
  const rows = await deps.db.query('SELECT id, version FROM groups WHERE version > 0');
  const cursors = Object.fromEntries(rows.map((r) => [text(r, 'id'), int(r, 'version')]));
  const response = await deps.transport.pull({ cursors });
  if (!response.ok) return response;
  const parsed = pullResponseSchema.safeParse(response.value);
  if (!parsed.success) return err({ kind: 'server', code: 'BAD_RESPONSE' });
  const { revokedGroupIds, cursors: next, ...snapshot } = parsed.data;
  await deps.db.transaction(async (tx) => {
    for (const groupId of revokedGroupIds) await purgeGroup(tx, groupId);
    await applySnapshot(tx, snapshot);
    for (const [groupId, version] of Object.entries(next)) {
      await tx.run('UPDATE groups SET version = ? WHERE id = ?', [version, groupId]);
    }
  });
  return ok(revokedGroupIds);
};

export const syncOnce = async (deps: EngineDeps): Promise<Result<SyncSummary, TransportError>> => {
  const pushed = await pushOutbox(deps);
  if (!pushed.ok) return pushed;
  const pulled = await pullChanges(deps);
  if (!pulled.ok) return pulled;
  return ok({ pushed: pushed.value, revoked: pulled.value });
};

/** Never runs two syncs at once; a request during a run schedules exactly one more. */
export const createSyncRunner = (run: () => Promise<Result<SyncSummary, TransportError>>) => {
  let active: Promise<Result<SyncSummary, TransportError>> | undefined;
  let queued: Promise<Result<SyncSummary, TransportError>> | undefined;
  const start = (): Promise<Result<SyncSummary, TransportError>> => {
    active = run().finally(() => {
      active = undefined;
    });
    return active;
  };
  return (): Promise<Result<SyncSummary, TransportError>> => {
    if (!active) return start();
    queued ??= active
      .catch(() => undefined)
      .then(() => {
        queued = undefined;
        return start();
      });
    return queued;
  };
};

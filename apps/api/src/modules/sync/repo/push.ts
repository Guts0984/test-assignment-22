// One transaction per batch. The idempotency record commits together with the change.
import { createHash } from 'node:crypto';
import type { Query, Sql } from '@kitty/db/client';
import { canonical } from '@kitty/shared/canonical';
import {
  MAX_RESULT_DETAILS,
  mutationInputSchema,
  type Mutation,
  type MutationResult,
} from '@kitty/shared/sync/protocol';
import { processMutation } from '../domain/process';
import type { Batch } from '../domain/state';
import { findProcessed, insertNewGroups, lockAndLoad, type LoadedBatch, type Stored } from './load';
import { writeBatch, type Fresh } from './write';

type Detail = { path: string; issue: string };
type Item = { id: string; hash: string; mutation?: Mutation; details?: Detail[] };

export const toItems = (raw: readonly unknown[]): Item[] =>
  raw.map((value) => {
    const id = String((value as { id: string }).id).toLowerCase();
    const parsed = mutationInputSchema.safeParse(value);
    return {
      id,
      hash: createHash('sha256').update(canonical(value)).digest('base64url'),
      mutation: parsed.success ? parsed.data : undefined,
      details: parsed.success
        ? undefined
        : parsed.error.issues.slice(0, MAX_RESULT_DETAILS).map((issue) => ({
            path: issue.path.join('.'),
            issue: issue.message.slice(0, 100),
          })),
    };
  });

const replay = (item: Item, userId: string, stored: Stored): MutationResult =>
  stored.user_id === userId && stored.payload_hash === item.hash
    ? { id: item.id, ...stored.result, replayed: true }
    : { id: item.id, status: 'rejected', code: 'IDEMPOTENCY_KEY_REUSED', replayed: false };

export type Applied = {
  results: MutationResult[];
  batch: Batch;
  /** The groups as stored before the batch, for the push snapshot. */
  records: LoadedBatch['records'];
};

/** BEGIN, the group locks, one read, one write, COMMIT: five statements for any batch. */
const run = (
  sql: Sql,
  who: { userId: string; deviceId: string; now: Date },
  items: readonly Item[],
): Promise<Applied> =>
  sql.transaction(async (query: Query) => {
    const mutations = items.flatMap((i) => (i.mutation ? [i.mutation] : []));
    const ids = items.map((i) => i.id);
    const creates = mutations.filter((m) => m.type === 'group.create');
    // Only a batch that creates a group needs this read before the locks.
    const seen = creates.length > 0 ? await findProcessed(query, ids) : new Map<string, Stored>();
    const createdGroups = await insertNewGroups(
      query,
      who.userId,
      items.flatMap((i) =>
        i.mutation?.type === 'group.create' && !seen.has(i.id) ? [i.mutation] : [],
      ),
    );
    // Read under the group locks: a parallel copy of this request has now committed.
    const { processed, records, ...loaded } = await lockAndLoad(query, ids, mutations);
    const batch: Batch = {
      ...who,
      ...loaded,
      createdGroups,
      history: [],
      newMembers: [],
      notifications: [],
    };

    const fresh: Fresh[] = [];
    const results = items.map((item): MutationResult => {
      const earlier = processed.get(item.id);
      if (earlier) return replay(item, who.userId, earlier);
      if (!item.mutation) {
        return {
          id: item.id,
          status: 'rejected',
          code: 'VALIDATION_FAILED',
          ...(item.details ? { details: item.details } : {}),
          replayed: false,
        };
      }
      const outcome = processMutation(batch, item.mutation);
      processed.set(item.id, {
        mutation_id: item.id,
        user_id: who.userId,
        payload_hash: item.hash,
        result: outcome,
      });
      fresh.push({ mutation_id: item.id, payload_hash: item.hash, result: outcome });
      return { id: item.id, ...outcome, replayed: false };
    });

    await writeBatch(query, batch, fresh);
    return { results, batch, records };
  });

const RACE = new Set(['23505', '40001', '40P01']);
const isRace = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && RACE.has(String(error.code));

/** Two requests can still collide on a brand new id; the retry then sees the winner. */
export const applyPush = async (
  sql: Sql,
  who: { userId: string; deviceId: string; now: Date },
  items: readonly Item[],
): Promise<Applied> => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run(sql, who, items);
    } catch (error) {
      if (attempt >= 3 || !isRace(error)) throw error;
    }
  }
};

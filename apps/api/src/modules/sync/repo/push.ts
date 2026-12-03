// One transaction per batch. The idempotency record commits together with the change.
import { createHash } from 'node:crypto';
import { Prisma, type Db, type Tx } from '@kitty/db/client';
import { canonical } from '@kitty/shared/canonical';
import {
  MAX_RESULT_DETAILS,
  mutationInputSchema,
  type Mutation,
  type MutationResult,
} from '@kitty/shared/sync/protocol';
import { processMutation } from '../domain/process';
import type { Batch, Outcome } from '../domain/state';
import { insertNewGroups, loadEntities, loadGroupsForUpdate } from './load';
import { writeBatch } from './write';

type Detail = { path: string; issue: string };
type Item = { id: string; hash: string; mutation?: Mutation; details?: Detail[] };
type Stored = { mutation_id: string; user_id: string; payload_hash: string; result: Outcome };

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

const findProcessed = async (tx: Tx, items: readonly Item[]): Promise<Map<string, Stored>> => {
  const rows = await tx.$queryRaw<Stored[]>`
    SELECT mutation_id, user_id, payload_hash, result FROM processed_mutations
     WHERE mutation_id = ANY(${items.map((i) => i.id)}::uuid[])`;
  return new Map(rows.map((r) => [r.mutation_id, r]));
};

const replay = (
  item: Item,
  userId: string,
  stored: { user_id: string; payload_hash: string; result: Outcome },
): MutationResult =>
  stored.user_id === userId && stored.payload_hash === item.hash
    ? { id: item.id, ...stored.result, replayed: true }
    : { id: item.id, status: 'rejected', code: 'IDEMPOTENCY_KEY_REUSED', replayed: false };

export type Applied = { results: MutationResult[]; batch: Batch };

const run = (
  db: Db,
  who: { userId: string; deviceId: string; now: Date },
  items: readonly Item[],
): Promise<Applied> =>
  db.$transaction(async (tx) => {
    const mutations = items.flatMap((i) => (i.mutation ? [i.mutation] : []));
    const seen = await findProcessed(tx, items);
    const createdGroups = await insertNewGroups(
      tx,
      who.userId,
      items.flatMap((i) =>
        i.mutation?.type === 'group.create' && !seen.has(i.id) ? [i.mutation] : [],
      ),
    );
    const groups = await loadGroupsForUpdate(tx, [...new Set(mutations.map((m) => m.groupId))]);
    // Read again under the group locks: a parallel copy of this request has now committed.
    const processed = await findProcessed(tx, items);
    const batch: Batch = {
      ...who,
      groups,
      ...(await loadEntities(tx, mutations)),
      createdGroups,
      history: [],
      newMembers: [],
      notifications: [],
    };

    const fresh: { mutation_id: string; payload_hash: string; result: Outcome }[] = [];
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

    await writeBatch(tx, batch);
    if (fresh.length > 0) {
      await tx.$executeRaw`
        INSERT INTO processed_mutations (mutation_id, user_id, payload_hash, result, created_at)
        SELECT mutation_id, ${who.userId}::uuid, payload_hash, result, ${who.now}
          FROM jsonb_to_recordset(${JSON.stringify(fresh)}::jsonb)
            AS r(mutation_id uuid, payload_hash text, result jsonb)`;
    }
    return { results, batch };
  });

const isRace = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError
    ? error.code === 'P2034' ||
      error.code === 'P2002' ||
      /23505|40001|40P01/.test(JSON.stringify(error.meta))
    : /unique constraint|deadlock|could not serialize/i.test(String(error));

/** Two requests can still collide on a brand new id; the retry then sees the winner. */
export const applyPush = async (
  db: Db,
  who: { userId: string; deviceId: string; now: Date },
  items: readonly Item[],
): Promise<Applied> => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run(db, who, items);
    } catch (error) {
      if (attempt >= 3 || !isRace(error)) throw error;
    }
  }
};

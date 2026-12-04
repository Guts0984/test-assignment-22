import { Inject, Injectable } from '@nestjs/common';
import { fixPendingRates } from '@kitty/db/fx';
import type { PullResponse, PushResponse } from '@kitty/shared/sync/protocol';
import type { Identity } from '../../common/rate-limit/policies';
import { CORE, type Core } from '../../infra/core';
import { pull, snapshotFromBatch, snapshotOf } from './repo/pull';
import { applyPush, toItems } from './repo/push';

@Injectable()
export class SyncService {
  constructor(@Inject(CORE) private readonly core: Core) {}

  async push(who: Identity, mutations: readonly unknown[]): Promise<PushResponse> {
    const { db, sql, now, rates, realtime, jobs } = this.core;
    const items = toItems(mutations);
    // The device id decides whose own edits never conflict, so it comes from the token,
    // never from the body.
    const { results, batch, records } = await applyPush(
      sql,
      { userId: who.userId, deviceId: who.deviceId, now: now() },
      items,
    );

    const changed = new Map(
      [...batch.groups].filter(([, g]) => g.changed).map(([id, g]) => [id, g.version]),
    );
    // Rates are fixed after commit: a slow or broken rates service never blocks a write.
    let ratesFixed = false;
    const pending = [...batch.expenses.values()].filter(
      (e) => e.dirty && !e.deletedAt && e.fx.status === 'pending',
    );
    if (pending.length > 0) {
      const groupIds = [...new Set(pending.map((e) => e.groupId))];
      const fixed = await fixPendingRates(db, rates, now, groupIds).catch((error: unknown) => {
        this.core.logger.warn({ reason: String(error) }, 'rate fixing deferred');
        return new Map<string, number>();
      });
      for (const [id, version] of fixed) changed.set(id, version);
      ratesFixed = fixed.size > 0;
    }
    for (const created of batch.createdGroups) await realtime.join(who.userId, created);
    for (const [groupId, version] of changed) realtime.groupChanged(groupId, version);
    // Never awaited: a slow Redis must not slow the request, and the reconciler finds any
    // push whose job was not enqueued.
    void jobs.pushesPending(batch.notifications.length);

    const touched = {
      groupIds: [...batch.groups.keys()],
      expenseIds: items.flatMap((i) =>
        i.mutation && 'expenseId' in i.mutation ? [i.mutation.expenseId] : [],
      ),
      settlementIds: items.flatMap((i) =>
        i.mutation && 'settlementId' in i.mutation ? [i.mutation.settlementId] : [],
      ),
    };
    // What the batch committed is already in memory; read it back only when something changed
    // it after the commit (a rate) or it changed group membership (a new group).
    const snapshot =
      (!ratesFixed && snapshotFromBatch(batch, records, touched)) ||
      (await snapshotOf(db, who.userId, touched));
    return { results, snapshot };
  }

  pull(who: Identity, cursors: Record<string, number>): Promise<PullResponse> {
    return pull(this.core.sql.query, who.userId, cursors);
  }
}

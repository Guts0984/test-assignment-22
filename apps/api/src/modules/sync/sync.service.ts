import { Inject, Injectable } from '@nestjs/common';
import { fixPendingRates } from '@kitty/db/fx';
import type { PullResponse, PushResponse } from '@kitty/shared/sync/protocol';
import type { Identity } from '../../common/rate-limit/policies';
import { CORE, type Core } from '../../infra/core';
import { pull, snapshotOf } from './repo/pull';
import { applyPush, toItems } from './repo/push';

@Injectable()
export class SyncService {
  constructor(@Inject(CORE) private readonly core: Core) {}

  async push(who: Identity, mutations: readonly unknown[]): Promise<PushResponse> {
    const { db, now, rates, realtime, jobs } = this.core;
    const items = toItems(mutations);
    // The device id decides whose own edits never conflict, so it comes from the token,
    // never from the body.
    const { results, batch } = await applyPush(
      db,
      { userId: who.userId, deviceId: who.deviceId, now: now() },
      items,
    );

    const changed = new Map(
      [...batch.groups].filter(([, g]) => g.changed).map(([id, g]) => [id, g.version]),
    );
    // Rates are fixed after commit: a slow or broken rates service never blocks a write.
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
    }
    for (const created of batch.createdGroups) await realtime.join(who.userId, created);
    for (const [groupId, version] of changed) realtime.groupChanged(groupId, version);
    await jobs.pushesPending(batch.notifications.length);

    const snapshot = await snapshotOf(db, who.userId, {
      groupIds: [...batch.groups.keys()],
      expenseIds: items.flatMap((i) =>
        i.mutation && 'expenseId' in i.mutation ? [i.mutation.expenseId] : [],
      ),
      settlementIds: items.flatMap((i) =>
        i.mutation && 'settlementId' in i.mutation ? [i.mutation.settlementId] : [],
      ),
    });
    return { results, snapshot };
  }

  pull(who: Identity, cursors: Record<string, number>): Promise<PullResponse> {
    return pull(this.core.db, who.userId, cursors);
  }
}

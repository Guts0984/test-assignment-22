// Sends due batches. The batch id is the provider's idempotency key, so a worker killed
// between "sent to the provider" and "marked sent" still produces one notification.
import { toNumber, type Db, type Tx } from '@kitty/db/client';
import { dataOf, type ExpenseRow } from '@kitty/db/records';
import type { Currency } from '@kitty/shared/money/currency';
import { shares } from '@kitty/shared/money/effect';
import type { SendPush } from '../../../infra/push-provider';
import { pushText, type PushItem } from '../domain/text';

type Batch = {
  id: string;
  device_id: string;
  user_id: string;
  group_id: string;
  attempts: number;
};
type Item = ExpenseRow & { actor_name: string };
type Deps = { db: Db; push: SendPush; now: () => Date; maxAttempts: number };

/** Locks the rows it relies on, so a removal or logout waits until this send is over. */
const target = async (tx: Tx, batch: Batch) => {
  const [device] = await tx.$queryRaw<{ push_token: string; platform: 'ios' | 'android' }[]>`
    SELECT push_token, platform FROM devices
     WHERE id = ${batch.device_id}::uuid AND user_id = ${batch.user_id}::uuid
       AND push_token IS NOT NULL AND revoked_at IS NULL FOR SHARE`;
  const [group] = await tx.$queryRaw<{ id: string; name: string }[]>`
    SELECT g.id, g.name FROM group_members m JOIN groups g ON g.id = m.group_id
     WHERE m.group_id = ${batch.group_id}::uuid AND m.user_id = ${batch.user_id}::uuid
       AND m.removed_at IS NULL FOR SHARE OF m`;
  return device && group ? { device, group } : undefined;
};

const itemsOf = async (tx: Tx, batch: Batch): Promise<PushItem[]> => {
  const rows = await tx.$queryRaw<Item[]>`
    SELECT e.*, u.display_name AS actor_name
      FROM push_deliveries d
      JOIN notification_events n ON n.id = d.event_id
      JOIN expenses e ON e.id = n.expense_id AND e.deleted_at IS NULL
      JOIN users u ON u.id = n.actor_id
     WHERE d.batch_id = ${batch.id}::uuid
     ORDER BY n.created_at, n.id`;
  return rows.map((row) => {
    const data = dataOf(row);
    return {
      expenseId: row.id,
      actorName: row.actor_name,
      title: data.title,
      shareMinor: toNumber(BigInt(shares(data, data.money.amountMinor).get(batch.user_id) ?? 0)),
      currency: data.money.currency as Currency,
    };
  });
};

const sendOne = (deps: Deps): Promise<boolean> =>
  deps.db.$transaction(
    async (tx) => {
      const [batch] = await tx.$queryRaw<Batch[]>`
        SELECT id, device_id, user_id, group_id, attempts FROM push_batches
         WHERE status = 'sending' AND due_at <= ${deps.now()}
         ORDER BY due_at LIMIT 1 FOR UPDATE SKIP LOCKED`;
      if (!batch) return false;
      const finish = (status: 'sent' | 'dropped', attempts: number) =>
        tx.pushBatch.update({
          where: { id: batch.id },
          data: { status, attempts, sentAt: status === 'sent' ? deps.now() : null },
        });
      const to = await target(tx, batch);
      const [first, ...rest] = to ? await itemsOf(tx, batch) : [];
      if (!to || !first) {
        await finish('dropped', batch.attempts);
        return true;
      }
      const text = pushText(to.group, [first, ...rest]);
      try {
        await deps.push({
          messageId: batch.id,
          token: to.device.push_token,
          platform: to.device.platform,
          ...text,
        });
        await finish('sent', batch.attempts + 1);
      } catch {
        const attempts = batch.attempts + 1;
        if (attempts >= deps.maxAttempts) {
          await finish('dropped', attempts);
        } else {
          const delay = Math.min(1_000 * 2 ** attempts, 300_000);
          await tx.pushBatch.update({
            where: { id: batch.id },
            data: { attempts, dueAt: new Date(deps.now().getTime() + delay) },
          });
        }
      }
      return true;
    },
    { timeout: 15_000 },
  );

export const sendDue = async (deps: Deps): Promise<void> => {
  await deps.db.$executeRaw`
    UPDATE push_batches SET status = 'sending'
     WHERE status = 'open' AND due_at <= ${deps.now()}`;
  while (await sendOne(deps));
};

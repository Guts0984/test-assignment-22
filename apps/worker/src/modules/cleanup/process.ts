// Removes receipts no live expense refers to, and objects no receipt refers to.
import { uploadKey, verifiedKey } from '@kitty/db/storage';
import type { Context } from '../../infra/context';

export const processCleanup = async (context: Context): Promise<void> => {
  const { db, storage, env, now } = context;
  const cutoff = new Date(now().getTime() - env.ORPHAN_RECEIPT_TTL_HOURS * 3_600_000);
  const dropped = await db.$queryRaw<{ id: string; group_id: string }[]>`
    DELETE FROM receipts r
     WHERE r.created_at < ${cutoff}
       AND NOT EXISTS (SELECT 1 FROM expenses e
                        WHERE e.receipt_id = r.id AND e.deleted_at IS NULL)
    RETURNING r.id, r.group_id`;
  await storage.remove(
    dropped.flatMap((r) => [uploadKey(r.group_id, r.id), verifiedKey(r.group_id, r.id)]),
  );
  // Left by a crash, or uploaded again after verification with a still valid link.
  const old = (await storage.list()).filter((o) => o.modifiedAt < cutoff);
  const known = new Set(
    (await db.receipt.findMany({ select: { objectKey: true } })).map((r) => r.objectKey),
  );
  await storage.remove(old.map((o) => o.key).filter((key) => !known.has(key)));
};

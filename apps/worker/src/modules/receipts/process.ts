// Verifies each upload and copies the cleaned bytes to a key phones cannot write.
// Idempotent: doing it twice, or on two workers at once, ends the same way.
import { uploadKey, verifiedKey } from '@kitty/db/storage';
import type { Context } from '../../infra/context';
import { cleanJpeg } from './domain/jpeg';

const verify = async (
  context: Context,
  receipt: { id: string; groupId: string },
): Promise<void> => {
  const { db, storage, env, now } = context;
  const source = uploadKey(receipt.groupId, receipt.id);
  const size = await storage.size(source);
  if (size === undefined) return;
  const bytes = size > env.RECEIPT_MAX_BYTES ? undefined : await storage.get(source);
  const clean = bytes && cleanJpeg(bytes);
  if (clean) await storage.put(verifiedKey(receipt.groupId, receipt.id), clean);
  // Another worker may have finished first; only a waiting receipt changes state.
  await db.receipt.updateMany({
    where: { id: receipt.id, status: 'awaiting_upload' },
    data: clean
      ? { status: 'verified', sizeBytes: clean.length, verifiedAt: now() }
      : { status: 'rejected', sizeBytes: size },
  });
  await storage.remove([source]);
};

export const processReceipts = async (context: Context): Promise<void> => {
  const waiting = await context.db.receipt.findMany({
    where: { status: 'awaiting_upload' },
    orderBy: { createdAt: 'asc' },
    take: 200,
  });
  for (const receipt of waiting) {
    await verify(context, receipt).catch((error: unknown) =>
      context.logger.warn({ receiptId: receipt.id, reason: String(error) }, 'receipt deferred'),
    );
  }
};

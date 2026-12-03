// Moves queued photos to the server. Every step is persisted, so a killed app continues
// where it stopped; the transfer itself runs in the native background uploader.
import { z } from 'zod';
import { editExpense } from '@kitty/shared/sync/local/commands';
import { expenseDataSchema } from '@kitty/shared/schemas/expense';
import { text } from '@kitty/shared/sync/local/port';
import { call } from '@/shared/api/call';
import { receiptsCreate, receiptsUploaded } from '@/shared/api/generated/client';
import { logger } from '@/shared/lib/logger';
import type { Services } from '@/shared/model/services';

const signedSchema = z.object({ url: z.string(), fields: z.record(z.string(), z.string()) });

type Upload = { id: string; groupId: string; expenseId: string; path: string; state: string };

export const queueReceipt = async (
  services: Services,
  input: { receiptId: string; groupId: string; expenseId: string; uri: string },
): Promise<void> => {
  const path = await services.files.keepReceipt(input.uri, input.groupId, input.receiptId);
  await services.db.run(
    "INSERT OR REPLACE INTO uploads (id, group_id, expense_id, path, state) VALUES (?, ?, ?, ?, 'queued')",
    [input.receiptId, input.groupId, input.expenseId, path],
  );
};

const forget = async (services: Services, upload: Upload): Promise<void> => {
  await services.db.run('DELETE FROM uploads WHERE id = ?', [upload.id]);
  await services.files.remove(upload.path);
};

const setState = (services: Services, id: string, state: string): Promise<void> =>
  services.db.run('UPDATE uploads SET state = ? WHERE id = ?', [state, id]);

const localExpense = async (services: Services, id: string) => {
  const [row] = await services.db.query(
    'SELECT data_json FROM expenses WHERE id = ? AND deleted = 0',
    [id],
  );
  return row ? expenseDataSchema.parse(JSON.parse(text(row, 'data_json'))) : undefined;
};

const begin = async (services: Services, upload: Upload): Promise<void> => {
  const reply = await call(() => receiptsCreate(upload.groupId, { id: upload.id }));
  if (!reply.ok) {
    // Offline or not synced yet: try again later. Refused for good: drop the photo.
    if (reply.error.code === 'GROUP_ACCESS_REVOKED') await forget(services, upload);
    return;
  }
  const signed = signedSchema.parse(reply.value);
  await services.uploads.enqueue(upload.id, signed.url, signed.fields, upload.path);
  await setState(services, upload.id, 'uploading');
};

const finish = async (services: Services, upload: Upload): Promise<void> => {
  const reply = await call(() => receiptsUploaded(upload.groupId, upload.id));
  if (!reply.ok) return;
  const data = await localExpense(services, upload.expenseId);
  if (!data) return forget(services, upload);
  await editExpense(
    { db: services.db, now: services.now, newId: services.newId },
    upload.expenseId,
    { ...data, receiptId: upload.id },
  );
  // The photo stays until the server has accepted the attachment.
  await setState(services, upload.id, 'attached');
  void services.sync.request();
};

// The attachment has left the outbox: accepted, or refused because the server had swept
// the upload before the change arrived. Only the second case needs the photo again.
const confirm = async (services: Services, upload: Upload): Promise<void> => {
  const [waiting] = await services.db.query('SELECT 1 FROM outbox WHERE entity_id = ? LIMIT 1', [
    upload.expenseId,
  ]);
  if (waiting) return;
  const data = await localExpense(services, upload.expenseId);
  if (!data || data.receiptId === upload.id) return forget(services, upload);
  const reply = await call(() => receiptsUploaded(upload.groupId, upload.id));
  if (!reply.ok && reply.error.code === 'RECEIPT_NOT_FOUND') {
    return setState(services, upload.id, 'queued');
  }
  // The server still has the upload (replaced, or rejected by checks): nothing to resend.
  if (reply.ok) await forget(services, upload);
};

const step = async (services: Services, upload: Upload): Promise<void> => {
  if (upload.state === 'queued') return begin(services, upload);
  if (upload.state === 'attached') return confirm(services, upload);
  const status = await services.uploads.status(upload.id);
  if (status === 'succeeded') return finish(services, upload);
  // The signed link expired or the system dropped the job: sign a new one.
  if (status !== 'pending') await setState(services, upload.id, 'queued');
};

let running: Promise<number> | undefined;

/** Returns how many uploads are still waiting. */
export const processUploads = (services: Services): Promise<number> => {
  const run = async (): Promise<number> => {
    const rows = await services.db.query('SELECT * FROM uploads ORDER BY id');
    for (const r of rows) {
      await step(services, {
        id: text(r, 'id'),
        groupId: text(r, 'group_id'),
        expenseId: text(r, 'expense_id'),
        path: text(r, 'path'),
        state: text(r, 'state'),
      }).catch((error: unknown) => {
        // Retried on the next pass; the reason must not vanish.
        logger.warn('receipt upload step failed', { id: text(r, 'id'), error: String(error) });
      });
    }
    const [left] = await services.db.query('SELECT count(*) AS n FROM uploads');
    return Number(left?.n ?? 0);
  };
  running ??= run().finally(() => {
    running = undefined;
  });
  return running;
};

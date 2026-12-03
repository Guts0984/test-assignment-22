import { Inject, Injectable } from '@nestjs/common';
import { uploadKey, verifiedKey } from '@kitty/db/storage';
import { apiError } from '../../common/errors';
import { CORE, type Core } from '../../infra/core';

@Injectable()
export class ReceiptsService {
  constructor(@Inject(CORE) private readonly core: Core) {}

  /** Signed URLs name the host the phone already talks to, if it is an allowed one. */
  private origin(requested: string): string {
    const allowed = this.core.env.PUBLIC_UPLOAD_ORIGINS.split(',').map((o) => o.trim());
    return (
      allowed.find((o) => new URL(o).host === requested) ?? allowed[0] ?? this.core.env.S3_ENDPOINT
    );
  }

  /** Idempotent by receipt id: a retried attach is the same receipt. */
  async create(groupId: string, userId: string, id: string, host: string) {
    const { db, env, storage, now } = this.core;
    await db.$executeRaw`
      INSERT INTO receipts (id, group_id, uploader_id, object_key, status, created_at)
      VALUES (${id}::uuid, ${groupId}::uuid, ${userId}::uuid, ${verifiedKey(groupId, id)},
              'awaiting_upload', ${now()})
      ON CONFLICT (id) DO NOTHING`;
    const receipt = await db.receipt.findUnique({ where: { id } });
    if (receipt?.groupId !== groupId || receipt.uploaderId !== userId) {
      throw apiError('ID_CONFLICT');
    }
    const signed = await storage.presignUpload(
      this.origin(host),
      uploadKey(groupId, id),
      env.RECEIPT_MAX_BYTES,
      env.RECEIPT_UPLOAD_TTL_SEC,
    );
    return { url: signed.url, fields: signed.fields, maxBytes: env.RECEIPT_MAX_BYTES };
  }

  private async find(groupId: string, id: string) {
    const receipt = await this.core.db.receipt.findUnique({ where: { id } });
    // A receipt of another group does not exist as far as this group is concerned.
    if (receipt?.groupId !== groupId) throw apiError('RECEIPT_NOT_FOUND');
    return receipt;
  }

  async uploaded(groupId: string, id: string): Promise<void> {
    await this.find(groupId, id);
    await this.core.jobs.nudge('receipts');
  }

  /** Only bytes the worker has verified are ever handed out. */
  async url(groupId: string, id: string, host: string) {
    const receipt = await this.find(groupId, id);
    if (receipt.status === 'rejected') throw apiError('RECEIPT_INVALID');
    if (receipt.status !== 'verified') throw apiError('RECEIPT_NOT_READY');
    const { env, storage } = this.core;
    const expiresInSec = env.RECEIPT_URL_TTL_SEC;
    const url = await storage.presignDownload(this.origin(host), receipt.objectKey, expiresInSec);
    return { url, expiresInSec };
  }
}

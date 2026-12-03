// The private receipt bucket. Phones never get credentials, only short-lived signed URLs.
import {
  CreateBucketCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

export type StorageConfig = {
  readonly endpoint: string;
  readonly region: string;
  readonly bucket: string;
  readonly accessKey: string;
  readonly secretKey: string;
};

export const RECEIPT_TYPE = 'image/jpeg';
/** Where phones upload. Nothing here is ever served back. */
export const uploadKey = (groupId: string, receiptId: string): string =>
  `uploads/${groupId}/${receiptId}.jpg`;
/** Where the worker puts verified bytes. Phones cannot write here. */
export const verifiedKey = (groupId: string, receiptId: string): string =>
  `receipts/${groupId}/${receiptId}.jpg`;

const isMissing = (error: unknown): boolean =>
  ['NotFound', 'NoSuchKey'].includes((error as { name?: string }).name ?? '');

export const createStorage = (config: StorageConfig) => {
  const client = (endpoint: string) =>
    new S3Client({
      endpoint,
      region: config.region,
      forcePathStyle: true,
      credentials: { accessKeyId: config.accessKey, secretAccessKey: config.secretKey },
    });
  const internal = client(config.endpoint);
  const { bucket: Bucket } = config;

  return {
    ensureBucket: async (): Promise<void> => {
      await internal.send(new CreateBucketCommand({ Bucket })).catch((error: unknown) => {
        const name = (error as { name?: string }).name;
        if (name !== 'BucketAlreadyOwnedByYou' && name !== 'BucketAlreadyExists') throw error;
      });
    },
    /** POST policy: this key, this content type, at most maxBytes. */
    presignUpload: (origin: string, key: string, maxBytes: number, ttlSec: number) =>
      createPresignedPost(client(origin), {
        Bucket,
        Key: key,
        Expires: ttlSec,
        Fields: { 'Content-Type': RECEIPT_TYPE },
        Conditions: [
          ['content-length-range', 1, maxBytes],
          ['eq', '$Content-Type', RECEIPT_TYPE],
        ],
      }),
    presignDownload: (origin: string, key: string, ttlSec: number): Promise<string> =>
      getSignedUrl(client(origin), new GetObjectCommand({ Bucket, Key: key }), {
        expiresIn: ttlSec,
      }),
    size: async (key: string): Promise<number | undefined> => {
      try {
        const head = await internal.send(new HeadObjectCommand({ Bucket, Key: key }));
        return head.ContentLength;
      } catch (error) {
        if (isMissing(error)) return undefined;
        throw error;
      }
    },
    get: async (key: string): Promise<Buffer | undefined> => {
      try {
        const found = await internal.send(new GetObjectCommand({ Bucket, Key: key }));
        const bytes = await found.Body?.transformToByteArray();
        return bytes ? Buffer.from(bytes) : undefined;
      } catch (error) {
        if (isMissing(error)) return undefined;
        throw error;
      }
    },
    put: async (key: string, body: Buffer): Promise<void> => {
      await internal.send(
        new PutObjectCommand({ Bucket, Key: key, Body: body, ContentType: RECEIPT_TYPE }),
      );
    },
    remove: async (keys: readonly string[]): Promise<void> => {
      if (keys.length === 0) return;
      await internal.send(
        new DeleteObjectsCommand({ Bucket, Delete: { Objects: keys.map((Key) => ({ Key })) } }),
      );
    },
    list: async (): Promise<{ key: string; modifiedAt: Date }[]> => {
      const all: { key: string; modifiedAt: Date }[] = [];
      let token: string | undefined;
      do {
        const page = await internal.send(
          new ListObjectsV2Command({ Bucket, ContinuationToken: token }),
        );
        for (const object of page.Contents ?? []) {
          if (object.Key) {
            all.push({ key: object.Key, modifiedAt: object.LastModified ?? new Date(0) });
          }
        }
        token = page.NextContinuationToken;
      } while (token);
      return all;
    },
  };
};

export type Storage = ReturnType<typeof createStorage>;

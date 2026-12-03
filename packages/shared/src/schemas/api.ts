// REST request and response contracts. OpenAPI and the mobile client are generated from these.
import { z } from 'zod';
import { currencySchema, idSchema, textSchema } from './common';
import { groupRecordSchema } from '../sync/protocol';

export const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(320));
export const passwordSchema = z.string().min(8).max(128);
export const platformSchema = z.enum(['ios', 'android']);

const device = { deviceId: idSchema, platform: platformSchema };

export const registerSchema = z.strictObject({
  email: emailSchema,
  password: passwordSchema,
  displayName: textSchema(60),
  ...device,
});
export const loginSchema = z.strictObject({
  email: emailSchema,
  password: z.string().min(1).max(128),
  ...device,
});
export const refreshSchema = z.strictObject({
  refreshToken: z.string().min(20).max(200),
  deviceId: idSchema,
});

export const userSchema = z.strictObject({
  id: idSchema,
  email: z.string(),
  displayName: z.string(),
});
export const tokensSchema = z.strictObject({
  accessToken: z.string(),
  refreshToken: z.string(),
  expiresInSec: z.number().int(),
});
export const sessionSchema = z.strictObject({ user: userSchema, tokens: tokensSchema });

export const deviceUpdateSchema = z.strictObject({
  pushToken: z.string().min(8).max(200),
  platform: platformSchema,
});

export const createGroupSchema = z.strictObject({
  id: idSchema,
  name: textSchema(80),
  baseCurrency: currencySchema,
});
export const groupSchema = groupRecordSchema;
export const groupListSchema = z.strictObject({ groups: z.array(groupRecordSchema) });

export const inviteSchema = z.strictObject({
  code: z.string(),
  url: z.string(),
  expiresAt: z.string(),
});
export const invitePreviewSchema = z.strictObject({
  groupId: idSchema,
  groupName: z.string(),
  memberCount: z.number().int(),
  alreadyMember: z.boolean(),
});
export const inviteCodeSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const receiptCreateSchema = z.strictObject({ id: idSchema });
export const receiptUploadSchema = z.object({
  url: z.string(),
  fields: z.record(z.string(), z.string()),
  maxBytes: z.number().int(),
});
export const receiptUrlSchema = z.object({ url: z.string(), expiresInSec: z.number().int() });

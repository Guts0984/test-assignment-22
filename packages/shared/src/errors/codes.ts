import { z } from 'zod';

/** Closed set of stable error codes, shared by every endpoint and by sync results. */
export const ERROR_CODES = [
  'VALIDATION_FAILED',
  'BAD_JSON',
  'PAYLOAD_TOO_LARGE',
  'UNSUPPORTED_MEDIA_TYPE',
  'UNAUTHORIZED',
  'INVALID_CREDENTIALS',
  'EMAIL_TAKEN',
  'REFRESH_INVALID',
  'REFRESH_REUSED',
  'REFRESH_RACE',
  'FORBIDDEN',
  'NOT_FOUND',
  'GROUP_ACCESS_REVOKED',
  'OWNER_REQUIRED',
  'OWNER_CANNOT_LEAVE',
  'INVITE_INVALID',
  'NOT_A_MEMBER',
  'EXPENSE_NOT_FOUND',
  'EXPENSE_DELETED',
  'SETTLEMENT_NOT_FOUND',
  'ID_CONFLICT',
  'DEVICE_IN_USE',
  'VERSION_INVALID',
  'IDEMPOTENCY_KEY_REUSED',
  'RECEIPT_NOT_FOUND',
  'RECEIPT_INVALID',
  'RECEIPT_NOT_READY',
  'AMOUNT_TOO_LARGE',
  'RATE_LIMITED',
  'SERVICE_UNAVAILABLE',
  'INTERNAL',
] as const;

export const errorCodeSchema = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof errorCodeSchema>;

export const errorResponseSchema = z.strictObject({
  error: z.strictObject({
    code: errorCodeSchema,
    message: z.string(),
    details: z.array(z.strictObject({ path: z.string(), issue: z.string() })).optional(),
    requestId: z.string(),
  }),
});
export type ErrorResponse = z.infer<typeof errorResponseSchema>;

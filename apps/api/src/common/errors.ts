import { HttpException } from '@nestjs/common';
import type { ErrorCode } from '@kitty/shared/errors/codes';

const STATUS: Record<ErrorCode, number> = {
  VALIDATION_FAILED: 400,
  BAD_JSON: 400,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  UNAUTHORIZED: 401,
  INVALID_CREDENTIALS: 401,
  EMAIL_TAKEN: 409,
  REFRESH_INVALID: 401,
  REFRESH_REUSED: 401,
  REFRESH_RACE: 409,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  GROUP_ACCESS_REVOKED: 403,
  OWNER_REQUIRED: 403,
  OWNER_CANNOT_LEAVE: 409,
  INVITE_INVALID: 404,
  NOT_A_MEMBER: 422,
  EXPENSE_NOT_FOUND: 404,
  EXPENSE_DELETED: 410,
  SETTLEMENT_NOT_FOUND: 404,
  ID_CONFLICT: 409,
  DEVICE_IN_USE: 409,
  VERSION_INVALID: 409,
  IDEMPOTENCY_KEY_REUSED: 409,
  RECEIPT_NOT_FOUND: 404,
  RECEIPT_INVALID: 422,
  RECEIPT_NOT_READY: 409,
  AMOUNT_TOO_LARGE: 422,
  RATE_LIMITED: 429,
  SERVICE_UNAVAILABLE: 503,
  INTERNAL: 500,
};

const MESSAGE: Partial<Record<ErrorCode, string>> = {
  INVALID_CREDENTIALS: 'Email or password is incorrect',
  RATE_LIMITED: 'Too many requests, try again later',
  INTERNAL: 'Something went wrong on our side',
};

export type Detail = { readonly path: string; readonly issue: string };

export const statusOf = (code: ErrorCode): number => STATUS[code];
export const messageOf = (code: ErrorCode): string =>
  MESSAGE[code] ?? code.toLowerCase().replace(/_/g, ' ');

/** The one way to fail a request: a stable code, never a free-form body. */
export const apiError = (code: ErrorCode, details?: readonly Detail[]): HttpException =>
  new HttpException({ code, details }, statusOf(code));

import { Catch, HttpException, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import { ZodValidationException } from 'nestjs-zod';
import type { Request, Response } from 'express';
import type { ZodError } from 'zod';
import { errorCodeSchema, type ErrorCode, type ErrorResponse } from '@kitty/shared/errors/codes';
import { apiError, messageOf, statusOf, type Detail } from './errors';

type Normalized = { code: ErrorCode; details?: readonly Detail[] };

const zodDetails = (error: ZodError): Detail[] =>
  error.issues.slice(0, 20).map((issue) => ({
    path: issue.path.join('.').slice(0, 100),
    issue: (issue.code === 'custom' ? issue.message : issue.code).slice(0, 100),
  }));

/** Maps anything thrown anywhere to a code from the closed set. */
export const normalize = (error: unknown): Normalized => {
  if (error instanceof ZodValidationException) {
    return { code: 'VALIDATION_FAILED', details: zodDetails(error.getZodError() as ZodError) };
  }
  if (error instanceof HttpException) {
    const body = error.getResponse() as { code?: unknown; details?: Detail[] };
    const code = errorCodeSchema.safeParse(body.code);
    if (code.success) return { code: code.data, details: body.details };
    if (error.getStatus() === 404) return { code: 'NOT_FOUND' };
    if (error.getStatus() === 413) return { code: 'PAYLOAD_TOO_LARGE' };
    if (error.getStatus() < 500) return { code: 'VALIDATION_FAILED' };
  }
  // Errors from the body parser, raised before Nest routing.
  const type = (error as { type?: unknown } | null)?.type;
  if (type === 'entity.too.large') return { code: 'PAYLOAD_TOO_LARGE' };
  if (type === 'entity.parse.failed') return { code: 'BAD_JSON' };
  if (type === 'encoding.unsupported' || type === 'charset.unsupported') {
    return { code: 'UNSUPPORTED_MEDIA_TYPE' };
  }
  if (typeof type === 'string') return { code: 'BAD_JSON' };
  return { code: 'INTERNAL' };
};

export const errorBody = (found: Normalized, requestId: string): ErrorResponse => ({
  error: {
    code: found.code,
    message: messageOf(found.code),
    ...(found.details ? { details: [...found.details] } : {}),
    requestId,
  },
});

export type Log = (entry: Record<string, unknown>, message: string) => void;

export const sendError = (res: Response, req: Request, error: unknown, log: Log): void => {
  const found = normalize(error);
  const requestId = String(res.getHeader('x-request-id') ?? '');
  if (found.code === 'INTERNAL') {
    // The stack stays in the server log; the client only gets the request id.
    const stack = error instanceof Error ? error.stack : String(error);
    log({ requestId, path: req.path, stack }, 'unhandled error');
  }
  res.status(statusOf(found.code)).json(errorBody(found, requestId));
};

@Catch()
export class ErrorFilter implements ExceptionFilter {
  constructor(private readonly log: Log) {}

  catch(error: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    sendError(http.getResponse<Response>(), http.getRequest<Request>(), error, this.log);
  }
}

export { apiError };

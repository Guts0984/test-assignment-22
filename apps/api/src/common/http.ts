// HTTP edge: ids, security headers, CORS, strict content types, body limits, access log.
import type { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import type { Env } from '../config/env';
import { apiError, ErrorFilter, sendError, type Log } from './error.filter';
import type { Logger } from './logger';

/** The access log has no query strings, headers or bodies: nothing secret can reach it. */
const safePath = (path: string): string => path.replace(/\/(invites|i)\/[^/]+/, '/$1/:code');

export const configureHttp = (
  app: NestExpressApplication,
  env: Env,
  logger: Logger,
  queries: AsyncLocalStorage<{ count: number }>,
): void => {
  const log: Log = (entry, message) => logger.error(entry, message);
  app.set('trust proxy', env.TRUSTED_PROXY_CIDRS);
  app.set('query parser', 'simple');
  app.disable('x-powered-by');

  app.use((req: Request, res: Response, next: NextFunction) => {
    const requestId = randomUUID();
    const started = process.hrtime.bigint();
    res.setHeader('x-request-id', requestId);
    res.on('finish', () => {
      const ms = Number((process.hrtime.bigint() - started) / 1_000_000n);
      logger.info(
        { requestId, method: req.method, path: safePath(req.path), status: res.statusCode, ms },
        'request',
      );
    });
    next();
  });
  app.use(
    helmet({
      // Swagger UI needs inline styles and scripts.
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
          upgradeInsecureRequests: null,
        },
      },
    }),
  );
  app.enableCors({ origin: [...env.CORS_ORIGINS], credentials: false });

  app.use((req: Request, res: Response, next: NextFunction) => {
    const length = req.headers['content-length'];
    const hasBody =
      (length !== undefined && length !== '0') || req.headers['transfer-encoding'] !== undefined;
    if (hasBody && !req.is('application/json')) {
      return sendError(res, req, apiError('UNSUPPORTED_MEDIA_TYPE'), log);
    }
    next();
  });
  app.use(express.json({ limit: env.BODY_LIMIT_BYTES }));
  if (env.QUERY_COUNTER) {
    // Perf and tests only: reports how many SQL statements the request ran.
    app.use((_req: Request, res: Response, next: NextFunction) => {
      const store = { count: 0 };
      const writeHead = res.writeHead.bind(res) as (...args: unknown[]) => Response;
      res.writeHead = ((...args: unknown[]) => {
        res.setHeader('x-query-count', String(store.count));
        return writeHead(...args);
      }) as Response['writeHead'];
      queries.run(store, next);
    });
  }
  app.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
    sendError(res, req, error, log);
  });
  app.useGlobalFilters(new ErrorFilter(log));
};

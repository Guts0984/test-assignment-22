import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { API_IDLE_MS, configureHttpServer } from './http-server';

const template = readFileSync(
  join(__dirname, '../../../../infra/nginx/default.conf.template'),
  'utf8',
);

describe('keep-alive between nginx and the api', () => {
  it('lets nginx close idle upstream connections before the api does', () => {
    const upstream = /upstream api \{([\s\S]*?)\n\}/.exec(template)?.[1] ?? '';
    const nginxSeconds = Number(/keepalive_timeout (\d+)s;/.exec(upstream)?.[1]);
    expect(nginxSeconds).toBeGreaterThan(0);
    expect(API_IDLE_MS).toBeGreaterThan(nginxSeconds * 1000);
  });

  it('applies the timeouts to the server, headers last', () => {
    const server = createServer();
    configureHttpServer(server);
    expect(server.keepAliveTimeout).toBe(API_IDLE_MS);
    expect(server.headersTimeout).toBeGreaterThan(server.keepAliveTimeout);
  });
});

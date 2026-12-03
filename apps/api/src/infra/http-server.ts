import type { Server } from 'node:http';

/**
 * How long the api keeps an idle keep-alive connection. It must outlast nginx's upstream
 * keepalive_timeout (infra/nginx/default.conf.template), so nginx always closes an idle
 * connection first; otherwise a request can land on a socket the api is closing and the
 * client gets a 503.
 */
export const API_IDLE_MS = 35_000;

export const configureHttpServer = (server: Server): void => {
  server.keepAliveTimeout = API_IDLE_MS;
  server.headersTimeout = API_IDLE_MS + 1_000;
};

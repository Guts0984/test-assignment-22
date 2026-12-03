// Socket.IO on every api copy, joined by the Redis adapter. Websocket transport only, so
// nginx needs no sticky sessions. Events carry ids and versions, never data.
import type { Server as HttpServer } from 'node:http';
import { createAdapter } from '@socket.io/redis-adapter';
import type Redis from 'ioredis';
import { Server } from 'socket.io';
import type { Db } from '@kitty/db/client';
import type { Logger } from '../../common/logger';
import type { AccessTokens } from '../auth/domain/access-token';

type Deps = { db: Db; redis: Redis; accessTokens: AccessTokens; logger: Logger; prefix: string };

const groupRoom = (id: string): string => `group:${id}`;
const userRoom = (id: string): string => `user:${id}`;

const activeRooms = async (db: Db, userId: string): Promise<string[]> =>
  (await db.groupMember.findMany({ where: { userId, removedAt: null } })).map((m) =>
    groupRoom(m.groupId),
  );

export const createRealtime = (deps: Deps) => {
  let io: Server | undefined;
  let clients: Redis[] = [];

  const connect = (server: Server): void => {
    server.use((socket, next) => {
      const token = (socket.handshake.auth as { token?: unknown }).token;
      void (async () => {
        const identity =
          typeof token === 'string' ? await deps.accessTokens.verify(token) : undefined;
        if (!identity) return next(new Error('UNAUTHORIZED'));
        const rooms = [
          userRoom(identity.userId),
          `device:${identity.deviceId}`,
          ...(await activeRooms(deps.db, identity.userId)),
        ];
        await socket.join(rooms);
        // A removal that raced the join is caught by checking once more.
        const still = new Set(await activeRooms(deps.db, identity.userId));
        for (const room of rooms.filter((r) => r.startsWith('group:') && !still.has(r))) {
          await socket.leave(room);
        }
        next();
      })().catch(() => next(new Error('INTERNAL')));
    });
  };

  return {
    attach: (httpServer: HttpServer): void => {
      clients = [0, 1].map(() => deps.redis.duplicate({ enableOfflineQueue: true }));
      for (const client of clients) {
        client.on('error', (e) => deps.logger.warn({ reason: e.message }, 'socket redis error'));
      }
      const [pub, sub] = clients as [Redis, Redis];
      io = new Server(httpServer, {
        transports: ['websocket'],
        serveClient: false,
        maxHttpBufferSize: 4_096,
        adapter: createAdapter(pub, sub, { key: `${deps.prefix}:socket.io` }),
      });
      connect(io);
    },
    groupChanged: (groupId: string, version: number): void => {
      io?.to(groupRoom(groupId)).emit('group.changed', { groupId, version });
    },
    join: async (userId: string, groupId: string): Promise<void> => {
      io?.in(userRoom(userId)).socketsJoin(groupRoom(groupId));
      io?.to(userRoom(userId)).emit('access.changed', {});
    },
    /** Every copy drops the user's sockets from the room; the notice names no group. */
    revoke: async (userId: string, groupId: string): Promise<void> => {
      io?.in(userRoom(userId)).socketsLeave(groupRoom(groupId));
      io?.to(userRoom(userId)).emit('access.changed', {});
    },
    disconnectDevice: (deviceId: string): void => {
      io?.in(`device:${deviceId}`).disconnectSockets(true);
    },
    close: async (): Promise<void> => {
      io?.disconnectSockets(true);
      await new Promise<void>((resolve) => (io ? void io.close(() => resolve()) : resolve()));
      for (const client of clients) client.disconnect();
    },
  };
};

export type Realtime = ReturnType<typeof createRealtime>;

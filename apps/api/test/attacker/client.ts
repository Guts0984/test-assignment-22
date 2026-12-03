// A real HTTP client that can lie: any source IP on loopback, any header, any bytes.
import { request } from 'node:http';
import { randomUUID } from 'node:crypto';

export type Reply = {
  readonly status: number;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly text: string;
  readonly body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
};

export type SendOptions = {
  readonly body?: unknown;
  readonly raw?: string | Buffer;
  readonly headers?: Record<string, string>;
  readonly token?: string;
};

export const client = (target: { port: number; ip?: string; token?: string }) => {
  const send = (method: string, path: string, options: SendOptions = {}): Promise<Reply> =>
    new Promise((resolve, reject) => {
      const payload =
        options.raw ?? (options.body === undefined ? undefined : JSON.stringify(options.body));
      const token = options.token ?? target.token;
      const req = request(
        {
          host: '127.0.0.1',
          port: target.port,
          localAddress: target.ip ?? '127.0.0.1',
          method,
          path,
          headers: {
            ...(payload === undefined
              ? {}
              : {
                  'content-type': 'application/json',
                  'content-length': Buffer.byteLength(payload),
                }),
            ...(token ? { authorization: `Bearer ${token}` } : {}),
            ...options.headers,
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            let body: unknown;
            try {
              body = JSON.parse(text);
            } catch {
              body = undefined;
            }
            resolve({ status: res.statusCode ?? 0, headers: res.headers, text, body });
          });
        },
      );
      req.on('error', reject);
      req.end(payload);
    });
  return {
    send,
    get: (path: string, options?: SendOptions) => send('GET', path, options),
    post: (path: string, options?: SendOptions) => send('POST', path, options),
    put: (path: string, options?: SendOptions) => send('PUT', path, options),
    del: (path: string, options?: SendOptions) => send('DELETE', path, options),
  };
};

export type Account = {
  readonly userId: string;
  readonly email: string;
  readonly password: string;
  readonly deviceId: string;
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly http: ReturnType<typeof client>;
};

export const register = async (port: number, name = 'User'): Promise<Account> => {
  const email = `${name.toLowerCase()}-${randomUUID()}@test.dev`;
  const password = `pw-${randomUUID()}`;
  const deviceId = randomUUID();
  const reply = await client({ port }).post('/auth/register', {
    body: { email, password, displayName: name, deviceId, platform: 'android' },
  });
  if (reply.status !== 201) throw new Error(`register failed: ${reply.status} ${reply.text}`);
  const { accessToken, refreshToken } = reply.body.tokens;
  return {
    userId: reply.body.user.id,
    email,
    password,
    deviceId,
    accessToken,
    refreshToken,
    http: client({ port, token: accessToken }),
  };
};

export const createGroup = async (owner: Account, base = 'UAH'): Promise<string> => {
  const id = randomUUID();
  const reply = await owner.http.post('/groups', {
    body: { id, name: 'Trip', baseCurrency: base },
  });
  if (reply.status !== 201) throw new Error(`group failed: ${reply.status} ${reply.text}`);
  return id;
};

export const join = async (groupId: string, owner: Account, guest: Account): Promise<string> => {
  const invite = await owner.http.post(`/groups/${groupId}/invites`);
  const accepted = await guest.http.post(`/invites/${invite.body.code}/accept`);
  if (accepted.status !== 200) throw new Error(`join failed: ${accepted.status} ${accepted.text}`);
  return invite.body.code as string;
};

/** Truly parallel requests released together. */
export const burst = async <T>(n: number, fn: (index: number) => Promise<T>): Promise<T[]> => {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const all = Array.from({ length: n }, async (_, index) => {
    await gate;
    return fn(index);
  });
  release();
  return Promise.all(all);
};

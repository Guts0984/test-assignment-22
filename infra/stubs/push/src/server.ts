import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { z } from 'zod';

const sendSchema = z
  .object({
    messageId: z.string().min(1).max(200),
    token: z.string().min(1).max(500),
    platform: z.enum(['ios', 'android']),
    title: z.string().max(200),
    body: z.string().max(1000),
    url: z.string().max(500),
  })
  .strict();

export type SentPush = z.infer<typeof sendSchema> & {
  readonly receivedAt: string;
  readonly attempts: number;
};

const MAX_BODY = 16_384;

const digest = (value: string): Buffer => createHash('sha256').update(value).digest();

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const page = (sent: readonly SentPush[]): string => `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta http-equiv="refresh" content="3">
<title>Push stub</title>
<style>body{font:14px system-ui;margin:24px}table{border-collapse:collapse}td,th{border:1px solid #999;padding:4px 8px;text-align:left}</style>
<h1>Sent pushes (${sent.length})</h1>
<table><tr><th>Received</th><th>Platform</th><th>Device token</th><th>Title</th><th>Body</th><th>Opens</th><th>Attempts</th></tr>
${[...sent]
  .reverse()
  .map(
    (p) =>
      `<tr>${[
        p.receivedAt,
        p.platform,
        `…${p.token.slice(-8)}`,
        p.title,
        p.body,
        p.url,
        String(p.attempts),
      ]
        .map((cell) => `<td>${escapeHtml(cell)}</td>`)
        .join('')}</tr>`,
  )
  .join('')}
</table></html>`;

/**
 * Stand-in for APNs/FCM. Like a device collapsing identical notification ids, a repeated
 * messageId is recorded once (attempts counts the provider calls).
 */
export const createPushServer = (deps: { apiKey: string; now: () => Date }): Server => {
  const sent = new Map<string, SentPush>();
  const expected = digest(`Bearer ${deps.apiKey}`);

  return createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://stub');
    const send = (status: number, body: unknown): void => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };

    if (url.pathname === '/health') return send(200, { status: 'ok', service: 'push' });
    if (url.pathname === '/' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return void res.end(page([...sent.values()]));
    }
    if (url.pathname === '/sent' && req.method === 'GET') return send(200, [...sent.values()]);

    if (url.pathname === '/send' && req.method === 'POST') {
      if (!timingSafeEqual(digest(req.headers.authorization ?? ''), expected)) {
        return send(401, { code: 'UNAUTHORIZED' });
      }
      const chunks: Buffer[] = [];
      let size = 0;
      req.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size <= MAX_BODY) chunks.push(chunk);
      });
      req.on('end', () => {
        if (size > MAX_BODY) return send(413, { code: 'TOO_LARGE' });
        let json: unknown;
        try {
          json = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          return send(400, { code: 'BAD_JSON' });
        }
        const parsed = sendSchema.safeParse(json);
        if (!parsed.success) return send(400, { code: 'BAD_REQUEST' });
        const previous = sent.get(parsed.data.messageId);
        sent.set(
          parsed.data.messageId,
          previous
            ? { ...previous, attempts: previous.attempts + 1 }
            : { ...parsed.data, receivedAt: deps.now().toISOString(), attempts: 1 },
        );
        return send(200, { duplicate: previous !== undefined });
      });
      return;
    }

    return send(404, { code: 'NOT_FOUND' });
  });
};

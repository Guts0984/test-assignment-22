import { createServer, type Server } from 'node:http';
import { z } from 'zod';
import { lookup, type RateTable } from './table.ts';

const query = z.object({
  from: z.string().regex(/^[A-Z]{3}$/),
  to: z.string().regex(/^[A-Z]{3}$/),
  date: z.iso.date(),
});

const adminBody = z.object({
  down: z.boolean().optional(),
  override: z
    .object({
      date: z.iso.date(),
      currency: z.string().length(3),
      valueE9: z.number().int().positive(),
    })
    .optional(),
});

/** Test-only mutable state (outage, edited values), reachable only when admin is enabled. */
export const createRatesServer = (deps: { table: RateTable; adminEnabled: boolean }): Server => {
  let table = deps.table;
  let down = false;

  return createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://stub');
    const send = (status: number, body: unknown): void => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };

    if (url.pathname === '/health') return send(200, { status: 'ok', service: 'rates' });

    if (url.pathname === '/admin' && req.method === 'POST' && deps.adminEnabled) {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        let json: unknown;
        try {
          json = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          return send(400, { code: 'BAD_JSON' });
        }
        const parsed = adminBody.safeParse(json);
        if (!parsed.success) return send(400, { code: 'BAD_REQUEST' });
        down = parsed.data.down ?? down;
        const edit = parsed.data.override;
        if (edit) {
          const day = { ...table.days[edit.date], [edit.currency]: edit.valueE9 };
          table = { ...table, days: { ...table.days, [edit.date]: day } };
        }
        return send(200, { down });
      });
      return;
    }

    if (url.pathname === '/rate' && req.method === 'GET') {
      if (down) return send(503, { code: 'UNAVAILABLE' });
      const parsed = query.safeParse(Object.fromEntries(url.searchParams));
      if (!parsed.success) return send(400, { code: 'BAD_REQUEST' });
      const rate = lookup(table, parsed.data.from, parsed.data.to, parsed.data.date);
      return rate ? send(200, rate) : send(404, { code: 'NO_RATE' });
    }

    return send(404, { code: 'NOT_FOUND' });
  });
};

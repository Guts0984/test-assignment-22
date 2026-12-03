import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRatesServer } from '../src/server.ts';
import type { RateTable } from '../src/table.ts';

const table = JSON.parse(
  readFileSync(new URL('../data/rates.json', import.meta.url), 'utf8'),
) as RateTable;

const server = createRatesServer({ table, adminEnabled: false });
let base = '';

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.close();
});

const get = async (path: string) => {
  const res = await fetch(`${base}${path}`);
  return { status: res.status, body: (await res.json()) as Record<string, string> };
};

describe('rates stub', () => {
  it('returns an integer rate for the requested date', async () => {
    const { status, body } = await get('/rate?from=USD&to=UAH&date=2026-03-10');
    expect(status).toBe(200);
    expect(body.date).toBe('2026-03-10');
    expect(body.rateE9).toBe(String(table.days['2026-03-10']?.USD));
  });

  it('uses the latest earlier date on a weekend', async () => {
    const { body } = await get('/rate?from=EUR&to=UAH&date=2026-03-08');
    expect(body.date).toBe('2026-03-06');
  });

  it('has no rate before or far past the table', async () => {
    expect((await get('/rate?from=USD&to=UAH&date=2024-12-31')).status).toBe(404);
    expect((await get('/rate?from=USD&to=UAH&date=2031-01-01')).status).toBe(404);
  });

  it('rejects junk, unknown currencies and prototype keys', async () => {
    expect((await get('/rate?from=usd&to=UAH&date=2026-03-10')).status).toBe(400);
    expect((await get('/rate?from=USD&to=UAH&date=yesterday')).status).toBe(400);
    expect((await get('/rate?from=ZZZ&to=UAH&date=2026-03-10')).status).toBe(404);
    expect((await get('/rate?from=__proto__&to=UAH&date=2026-03-10')).status).toBe(400);
  });

  it('keeps the admin endpoint closed by default', async () => {
    const res = await fetch(`${base}/admin`, { method: 'POST', body: '{"down":true}' });
    expect(res.status).toBe(404);
    expect((await get('/rate?from=USD&to=UAH&date=2026-03-10')).status).toBe(200);
  });
});

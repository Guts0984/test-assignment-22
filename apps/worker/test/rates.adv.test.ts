// A rate that was unavailable when the expense arrived is fixed by the worker, and phones
// connected to any api copy are told.
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { io } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createGroup } from '../../api/test/attacker/client';
import { assertMoney } from '../../api/test/attacker/money';
import { createRatesServer } from '../../../infra/stubs/rates/src/server';
import { processRates } from '../src/modules/rates/process';
import { createWorld, listen, type World } from './world';

let world: World;
let rates: Server;
let url = '';
const admin = (down: boolean) =>
  fetch(`${url}/admin`, { method: 'POST', body: JSON.stringify({ down }) });

beforeAll(async () => {
  const table = {
    quote: 'UAH',
    scale: 1_000_000_000,
    days: { '2026-03-10': { USD: 40_000_000_000 } },
  };
  rates = createRatesServer({ table, adminEnabled: true });
  url = await listen(rates);
  expect((rates.address() as AddressInfo).port).toBeGreaterThan(0);
  world = await createWorld({ RATES_URL: url });
});
afterAll(async () => {
  await world.close();
  rates.close();
});

describe('pending rates', () => {
  it('fixes them once the rates service is back, and announces it', async () => {
    const anya = await world.phone('Anya');
    const groupId = await createGroup(anya);
    await admin(true);
    const usd = { date: '2026-03-10', money: { amountMinor: 90_000, currency: 'USD' as const } };
    const expenseId = await world.spend(anya, groupId, [anya], usd);
    const worker = world.worker();
    await processRates(worker);
    const row = () => world.api.core.db.expense.findUniqueOrThrow({ where: { id: expenseId } });
    expect((await row()).rateStatus).toBe('pending');

    const socket = io(`http://127.0.0.1:${world.api.port}`, {
      transports: ['websocket'],
      auth: { token: anya.accessToken },
    });
    const told: { groupId: string }[] = [];
    socket.on('group.changed', (event: { groupId: string }) => told.push(event));
    await new Promise<void>((resolve) => socket.once('connect', () => resolve()));
    await admin(false);
    await processRates(worker);
    await processRates(worker);
    await expect.poll(() => told, { timeout: 2_000 }).toMatchObject([{ groupId }]);
    expect((await row()).baseAmountMinor).toBe(3_600_000n);
    await assertMoney(world.api.core.db, groupId);
    socket.disconnect();
  });
});

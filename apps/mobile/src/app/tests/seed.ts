// A signed-in phone holding one group with two members.
import { applySnapshot } from '@kitty/shared/sync/local/apply';
import { setUser } from '@kitty/shared/sync/local/queries';
import { createFakes } from '@/shared/testing/world';
import { createServices } from '../providers/create-services';

export const ME = '11111111-1111-4111-8111-111111111111';
export const BEN = '22222222-2222-4222-8222-222222222222';
export const GROUP = '33333333-3333-4333-8333-333333333333';

export const signedInPhone = async () => {
  const fakes = createFakes();
  const first = await createServices(fakes.platform);
  fakes.secrets.set('refreshToken', 'refresh-token-value-000000');
  fakes.secrets.set('deviceId', '44444444-4444-4444-8444-444444444444');
  await setUser(first.db, ME);
  await first.db.run("INSERT INTO meta (key, value) VALUES ('display_name', 'Anya')");
  await first.db.transaction((tx) =>
    applySnapshot(tx, {
      groups: [
        {
          id: GROUP,
          name: 'Trip',
          baseCurrency: 'UAH',
          ownerId: ME,
          version: 1,
          members: [
            { userId: ME, displayName: 'Anya', role: 'owner', active: true },
            { userId: BEN, displayName: 'Ben', role: 'member', active: true },
          ],
        },
      ],
      expenses: [],
      settlements: [],
      history: [],
    }),
  );
  // A restart: services are built again from what is on the phone.
  const services = await createServices(fakes.platform);
  const deps = { db: services.db, now: services.now, newId: services.newId };
  return { fakes, services, deps };
};

export const dinner = {
  title: 'Dinner',
  category: 'food' as const,
  date: '2026-03-10',
  money: { amountMinor: 10_000, currency: 'UAH' as const },
  payers: [{ userId: ME, amountMinor: 10_000 }],
  split: { mode: 'equal' as const, participants: [{ userId: ME }, { userId: BEN }] },
  receiptId: null,
  note: '',
};

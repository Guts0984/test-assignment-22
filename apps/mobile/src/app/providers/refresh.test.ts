import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { createRefresher } from './refresh';

type Gate = { readonly open: () => void; readonly wait: Promise<void> };
const gate = (): Gate => {
  let open = (): void => undefined;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, wait };
};

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()));

/** A client with an active small query and an active big one over a value the test changes. */
const setup = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const order: string[] = [];
  const state = { value: 0, bigGate: undefined as Gate | undefined };
  const observe = (key: string, slow: boolean) => {
    const observer = new QueryObserver(client, {
      queryKey: [key, 'g'],
      queryFn: async () => {
        order.push(key);
        const seen = state.value;
        if (slow && state.bigGate) await state.bigGate.wait;
        return seen;
      },
    });
    return observer.subscribe(() => undefined);
  };
  const stop = [observe('expenses', true), observe('group', false)];
  const all = new Set(['expenses']);
  cleanups.push(() => {
    stop.forEach((s) => s());
    client.clear();
  });
  return {
    client,
    order,
    state,
    all,
  };
};

const settle = async (client: QueryClient): Promise<void> => {
  for (let i = 0; i < 50 && client.isFetching() > 0; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
};

describe('refresh after a local write', () => {
  it('reads the small queries before the whole-group lists', async () => {
    const { client, order, all } = setup();
    await settle(client);
    order.length = 0;
    createRefresher(client)(all);
    await settle(client);
    expect(order).toEqual(['group', 'expenses']);
  });

  it('runs exactly one more refresh for writes during one, and ends on the last state', async () => {
    const { client, order, state, all } = setup();
    await settle(client);
    order.length = 0;
    const refresh = createRefresher(client);
    state.bigGate = gate();
    state.value = 1;
    refresh(all);
    await new Promise((resolve) => setImmediate(resolve));
    // Two more writes while the big list is still reading value 1.
    state.value = 2;
    refresh(all);
    state.value = 3;
    refresh(all);
    const first = state.bigGate;
    state.bigGate = undefined;
    first.open();
    await settle(client);
    await settle(client);
    expect(order).toEqual(['group', 'expenses', 'group', 'expenses']);
    expect(client.getQueryData(['expenses', 'g'])).toBe(3);
    expect(client.getQueryData(['group', 'g'])).toBe(3);
  });

  it('leaves the whole-group lists alone when no table they read was written', async () => {
    const { client, order } = setup();
    await settle(client);
    order.length = 0;
    const refresh = createRefresher(client);
    refresh(new Set(['outbox']));
    await settle(client);
    expect(order).toEqual(['group']);
    refresh(new Set(['conflicts']));
    await settle(client);
    expect(order).toEqual(['group', 'group', 'expenses']);
    refresh(new Set(['*']));
    await settle(client);
    expect(order).toEqual(['group', 'group', 'expenses', 'group', 'expenses']);
  });
});

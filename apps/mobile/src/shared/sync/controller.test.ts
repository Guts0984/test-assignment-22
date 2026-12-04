import { createSyncController } from './controller';

/** A controller whose every sync fails as offline; counts the attempts. */
const offline = () => {
  let attempts = 0;
  const sync = createSyncController({
    engine: async () => {
      attempts += 1;
      throw new Error('network');
    },
    onSynced: async () => undefined,
    retryMs: [500, 2_000, 15_000],
  });
  return { sync, attempts: () => attempts };
};

describe('sync retries', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('backs off while offline', async () => {
    const { sync, attempts } = offline();
    await sync.request();
    await jest.advanceTimersByTimeAsync(500);
    await jest.advanceTimersByTimeAsync(2_000);
    expect(attempts()).toBe(3);
    // The next retry is 15 s away.
    await jest.advanceTimersByTimeAsync(14_000);
    expect(attempts()).toBe(3);
    sync.stop();
  });

  it('retries on the quick schedule again when the network is back', async () => {
    const { sync, attempts } = offline();
    await sync.request();
    await jest.advanceTimersByTimeAsync(2_500);
    expect(attempts()).toBe(3);
    // Back: one attempt at once, which can still fail while the new network settles...
    await sync.networkBack();
    expect(attempts()).toBe(4);
    // ...and the next one comes after 500 ms, not after the 15 s reached while offline.
    await jest.advanceTimersByTimeAsync(500);
    expect(attempts()).toBe(5);
    sync.stop();
  });
});

describe('sync after a local write', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const counting = () => {
    let runs = 0;
    const sync = createSyncController({
      engine: async () => {
        runs += 1;
        return undefined;
      },
      onSynced: async () => undefined,
      refreshWaitMs: 1_000,
    });
    return { sync, runs: () => runs };
  };

  it('waits for the screen refresh, then syncs once', async () => {
    const { sync, runs } = counting();
    sync.requestAfterRefresh();
    sync.requestAfterRefresh();
    await jest.advanceTimersByTimeAsync(0);
    expect(runs()).toBe(0);
    sync.refreshed();
    await jest.advanceTimersByTimeAsync(0);
    expect(runs()).toBe(1);
    // The backstop timer is gone, and a refresh with nothing deferred starts nothing.
    sync.refreshed();
    await jest.advanceTimersByTimeAsync(2_000);
    expect(runs()).toBe(1);
    sync.stop();
  });

  it('syncs anyway when no refresh comes', async () => {
    const { sync, runs } = counting();
    sync.requestAfterRefresh();
    await jest.advanceTimersByTimeAsync(999);
    expect(runs()).toBe(0);
    await jest.advanceTimersByTimeAsync(1);
    expect(runs()).toBe(1);
    sync.stop();
  });
});

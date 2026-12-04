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

import { abortInFlight, configureHttp, http } from './http';

/** Headers arrive, the body never ends: an answer cut off by a dropped network. */
const hanging = (): typeof fetch =>
  (async () =>
    ({
      status: 200,
      headers: new Headers(),
      text: () => new Promise<string>(() => undefined),
    }) as unknown as Response) as typeof fetch;

describe('http after the network drops mid-answer', () => {
  afterEach(() => jest.useRealTimers());

  it('gives up on a body that never ends when the network comes back', async () => {
    configureHttp({ baseUrl: 'http://api', fetch: hanging() });
    const pending = http('/sync/pull', { method: 'POST' });
    await new Promise((resolve) => setImmediate(resolve));
    abortInFlight();
    await expect(pending).rejects.toThrow('aborted');
  });

  it('times out a body that never ends', async () => {
    jest.useFakeTimers();
    configureHttp({ baseUrl: 'http://api', fetch: hanging() });
    const pending = http('/sync/pull', { method: 'POST' });
    const settled = expect(pending).rejects.toThrow('aborted');
    await jest.advanceTimersByTimeAsync(15_000);
    await settled;
  });

  it('leaves requests sent after the network came back alone', async () => {
    abortInFlight();
    configureHttp({
      baseUrl: 'http://api',
      fetch: (async () =>
        ({
          status: 200,
          headers: new Headers(),
          text: async () => '{"ok":true}',
        }) as unknown as Response) as typeof fetch,
    });
    await expect(http('/sync/pull')).resolves.toMatchObject({ status: 200, data: { ok: true } });
  });
});

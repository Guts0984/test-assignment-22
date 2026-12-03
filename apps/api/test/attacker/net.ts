// Toxiproxy between a client and the api: lost responses, resets, latency, offline.
// Read on use: the root .env is loaded after this module is imported.
const api = (): string => `http://127.0.0.1:${process.env.TOXIPROXY_API_PORT ?? '8474'}`;

const call = async (method: string, path: string, body?: unknown): Promise<Response> =>
  fetch(`${api()}${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

export const createProxy = async (upstreamPort: number, listenPort: number) => {
  const name = `test-${listenPort}`;
  await call('DELETE', `/proxies/${name}`);
  const created = await call('POST', '/proxies', {
    name,
    listen: `0.0.0.0:${listenPort}`,
    upstream: `host.docker.internal:${upstreamPort}`,
    enabled: true,
  });
  if (!created.ok) throw new Error(`toxiproxy: ${created.status} ${await created.text()}`);
  const toxic = async (type: string, stream: string, attributes: Record<string, number>) => {
    await call('POST', `/proxies/${name}/toxics`, { name: type, type, stream, attributes });
  };
  return {
    // The host port compose maps to this listener (TOXIPROXY_TEST_PORT_FIRST onwards).
    port: listenPort - 18_081 + Number(process.env.TOXIPROXY_TEST_PORT_FIRST ?? '18081'),
    /** The request reaches the server and commits; the answer never arrives. */
    dropResponses: () => toxic('limit_data', 'downstream', { bytes: 1 }),
    resetPeer: () => toxic('reset_peer', 'downstream', { timeout: 0 }),
    latency: (ms: number) => toxic('latency', 'downstream', { latency: ms, jitter: 0 }),
    heal: async () => {
      const response = await call('GET', `/proxies/${name}/toxics`);
      for (const t of (await response.json()) as { name: string }[]) {
        await call('DELETE', `/proxies/${name}/toxics/${t.name}`);
      }
    },
    remove: async () => void (await call('DELETE', `/proxies/${name}`)),
  };
};

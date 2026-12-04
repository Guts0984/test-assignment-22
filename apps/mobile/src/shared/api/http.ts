// Transport used by the generated client. The app configures it once at start.
export type HttpConfig = {
  readonly baseUrl: string;
  readonly accessToken: () => Promise<string | undefined>;
  /** Tries to get a new access token; true means the request is worth repeating. */
  readonly refresh: () => Promise<boolean>;
  readonly fetch: typeof fetch;
};

const TIMEOUT_MS = 15_000;

let config: HttpConfig = {
  baseUrl: '',
  accessToken: async () => undefined,
  refresh: async () => false,
  fetch: (...args) => fetch(...args),
};

export const configureHttp = (next: Partial<HttpConfig>): void => {
  config = { ...config, ...next };
};

// Sign-in and token calls carry no access token: asking for one would wait on the very
// refresh that is being sent.
const anonymous = (url: string): boolean => url.startsWith('/auth/') && url !== '/auth/me';

/** Requests on the wire: a network that dropped and came back leaves them hanging. */
const inFlight = new Set<AbortController>();

/**
 * Aborts every request sent before now. Called when the OS reports the network is back: an
 * answer cut off by the drop would otherwise hold its caller until the timeout.
 */
export const abortInFlight = (): void => {
  inFlight.forEach((abort) => abort.abort());
  inFlight.clear();
};

/** Status, headers and the whole body read under one timeout, so a cut-off answer cannot hang. */
const send = async (
  url: string,
  options: RequestInit,
): Promise<{ response: Response; text: string }> => {
  const token = anonymous(url) ? undefined : await config.accessToken();
  const headers = new Headers(options.headers);
  if (token) headers.set('authorization', `Bearer ${token}`);
  const abort = new AbortController();
  inFlight.add(abort);
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    const response = await config.fetch(`${config.baseUrl}${url}`, {
      ...options,
      headers,
      signal: abort.signal,
    });
    const text = await Promise.race([
      response.text(),
      new Promise<never>((_, reject) => {
        if (abort.signal.aborted) reject(new Error('aborted'));
        abort.signal.addEventListener('abort', () => reject(new Error('aborted')));
      }),
    ]);
    return { response, text };
  } finally {
    clearTimeout(timer);
    inFlight.delete(abort);
  }
};

/** Returns status and parsed body; network failures reject. */
export const http = async <T>(url: string, options: RequestInit = {}): Promise<T> => {
  let { response, text } = await send(url, options);
  if (response.status === 401 && !anonymous(url) && (await config.refresh())) {
    ({ response, text } = await send(url, options));
  }
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    data = undefined;
  }
  return { data, status: response.status, headers: response.headers } as T;
};

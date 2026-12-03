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

const send = async (url: string, options: RequestInit): Promise<Response> => {
  const token = anonymous(url) ? undefined : await config.accessToken();
  const headers = new Headers(options.headers);
  if (token) headers.set('authorization', `Bearer ${token}`);
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    return await config.fetch(`${config.baseUrl}${url}`, {
      ...options,
      headers,
      signal: abort.signal,
    });
  } finally {
    clearTimeout(timer);
  }
};

/** Returns status and parsed body; network failures reject. */
export const http = async <T>(url: string, options: RequestInit = {}): Promise<T> => {
  let response = await send(url, options);
  if (response.status === 401 && !anonymous(url) && (await config.refresh())) {
    response = await send(url, options);
  }
  const text = await response.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    data = undefined;
  }
  return { data, status: response.status, headers: response.headers } as T;
};

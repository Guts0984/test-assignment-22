// Transport used by the generated client. The app configures it once at start.
export type HttpConfig = {
  readonly baseUrl: string;
  readonly accessToken: () => Promise<string | undefined>;
  readonly fetch: typeof fetch;
};

let config: HttpConfig = {
  baseUrl: '',
  accessToken: async () => undefined,
  fetch: (...args) => fetch(...args),
};

export const configureHttp = (next: Partial<HttpConfig>): void => {
  config = { ...config, ...next };
};

/** Returns status and parsed body; network failures reject. */
export const http = async <T>(url: string, options: RequestInit = {}): Promise<T> => {
  const token = await config.accessToken();
  const headers = new Headers(options.headers);
  if (token) headers.set('authorization', `Bearer ${token}`);
  const response = await config.fetch(`${config.baseUrl}${url}`, { ...options, headers });
  const text = await response.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    data = undefined;
  }
  return { data, status: response.status, headers: response.headers } as T;
};

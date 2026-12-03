const SENSITIVE = /token|password|secret|authorization|code|url/i;

export const redact = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(redact);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k, SENSITIVE.test(k) ? '[redacted]' : redact(v)]),
  );
};

export const logger = {
  warn: (message: string, context: Record<string, unknown> = {}): void => {
    // The single place allowed to write to the device log.
    // eslint-disable-next-line no-console
    console.warn(message, JSON.stringify(redact(context)));
  },
  /** Perf builds only: one line `pnpm perf` reads from logcat. Never carries user data. */
  perf: (line: string): void => {
    // eslint-disable-next-line no-console
    console.info(`KITTY_PERF ${line}`);
  },
};

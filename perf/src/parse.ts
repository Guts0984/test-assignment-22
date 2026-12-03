// Pure readers for what the device and the stack print. Tested in test/parse.test.ts.

export type PerfLine = {
  /** Device clock, ms since the epoch (logcat -v epoch). */
  readonly at: number;
  readonly name: string;
  readonly fields: Readonly<Record<string, string>>;
};

const EPOCH = /^\s*(\d+\.\d+)\s/;

/** `KITTY_PERF <name> k=v…` lines, from the app (ReactNativeJS) or from `log -t KITTY_PERF`. */
export const perfLines = (logcat: string): PerfLine[] =>
  logcat.split('\n').flatMap((line) => {
    const time = EPOCH.exec(line);
    const body = /KITTY_PERF:?\s+(.*)$/.exec(line);
    if (!time?.[1] || !body?.[1]) return [];
    const [name = '', ...pairs] = body[1].trim().split(/\s+/);
    const fields = Object.fromEntries(
      pairs.flatMap((pair) => {
        const at = pair.indexOf('=');
        return at > 0 ? [[pair.slice(0, at), pair.slice(at + 1)]] : [];
      }),
    );
    return [{ at: Math.round(Number(time[1]) * 1000), name, fields }];
  });

/** When ActivityTaskManager logged the launch of a package, device clock ms. */
export const launchTimes = (logcat: string, pkg: string): number[] =>
  logcat.split('\n').flatMap((line) => {
    const time = EPOCH.exec(line);
    return time?.[1] && line.includes('ActivityTaskManager: START') && line.includes(`cmp=${pkg}/`)
      ? [Math.round(Number(time[1]) * 1000)]
      : [];
  });

export type NginxEntry = {
  readonly method: string;
  readonly path: string;
  readonly status: number;
  readonly bytes: number;
};

/** The `safe` access log format: `$remote_addr "$request_method $uri" $status $body_bytes_sent …`. */
export const nginxEntries = (log: string): NginxEntry[] =>
  log.split('\n').flatMap((line) => {
    const m = /"([A-Z]+) ([^" ]+)" (\d{3}) (\d+)/.exec(line);
    return m?.[1] && m[2] && m[3] && m[4]
      ? [{ method: m[1], path: m[2], status: Number(m[3]), bytes: Number(m[4]) }]
      : [];
  });

/** `Total frames rendered` and the longest frame in the histogram of `dumpsys gfxinfo`. */
export const gfxinfo = (
  dump: string,
): { frames: number; jankyFrames: number; maxFrameMs: number } => {
  const frames = Number(/Total frames rendered:\s*(\d+)/.exec(dump)?.[1] ?? 0);
  const jankyFrames = Number(/Janky frames:\s*(\d+)/.exec(dump)?.[1] ?? 0);
  const histogram = /HISTOGRAM:\s*(.*)/.exec(dump)?.[1] ?? '';
  const used = [...histogram.matchAll(/(\d+)ms=(\d+)/g)]
    .filter((m) => Number(m[2]) > 0)
    .map((m) => Number(m[1]));
  return { frames, jankyFrames, maxFrameMs: used.length > 0 ? Math.max(...used) : 0 };
};

/** TOTAL PSS of `dumpsys meminfo <pkg>`, in MB. */
export const pssMb = (dump: string): number | undefined => {
  const kb = /TOTAL PSS:\s*(\d+)/.exec(dump)?.[1] ?? /^\s*TOTAL\s+(\d+)/m.exec(dump)?.[1];
  return kb === undefined ? undefined : Number(kb) / 1024;
};

export const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? (sorted[mid] ?? 0) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
};

/** JS FPS over the counter's one-second windows that fall inside [from, to]. */
export const jsFps = (lines: readonly PerfLine[], from: number, to: number) => {
  const windows = lines.filter((l) => l.name === 'js-frames' && l.at >= from && l.at <= to);
  const frames = windows.reduce((sum, l) => sum + Number(l.fields.frames ?? 0), 0);
  const ms = windows.reduce((sum, l) => sum + Number(l.fields.ms ?? 0), 0);
  return {
    windows: windows.length,
    fps: ms > 0 ? (frames * 1000) / ms : undefined,
    maxGapMs: Math.max(0, ...windows.map((l) => Number(l.fields.maxGapMs ?? 0))),
    blankMaxMs: Math.max(0, ...windows.map((l) => Number(l.fields.blankMaxMs ?? 0))),
  };
};

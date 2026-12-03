// The server side of a measurement: the phone's only route (Toxiproxy) and the nginx log.
import { execFileSync } from 'node:child_process';
import { nginxEntries, type NginxEntry } from './parse.ts';
import type { PerfEnv } from './env.ts';

const atOf = (line: string): number => Date.parse(line.slice(0, line.indexOf(' ')));

/**
 * nginx access log lines (with the Docker daemon's timestamps) from `mark` on. Docker Desktop's
 * full read stops at the end of the first log file and `--tail` larger than the log returns
 * nothing, so the log is read from the end with growing windows until one reaches the mark.
 */
const nginxSince = (root: string, mark: number): string[] => {
  for (const tail of [500, 2_000, 8_000, 32_000]) {
    const lines = execFileSync(
      'docker',
      ['compose', 'logs', 'nginx', '--no-log-prefix', '-t', '--tail', String(tail)],
      { cwd: root, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 },
    )
      .split('\n')
      .filter((line) => Number.isFinite(atOf(line)));
    const first = lines[0];
    if (first !== undefined && atOf(first) < mark * 1000)
      return lines.filter((line) => atOf(line) >= mark * 1000);
  }
  throw new Error('perf: could not read the nginx log back to the mark');
};

/** Seconds on the Docker VM clock, the clock the log timestamps use (it can drift from the host's). */
const vmNow = (root: string): number =>
  Number(
    execFileSync('docker', ['compose', 'exec', '-T', 'nginx', 'date', '-u', '+%s'], {
      cwd: root,
      encoding: 'utf8',
    }).trim(),
  );

export const createStack = (env: PerfEnv, root: string) => {
  const toxiproxy = `http://127.0.0.1:${env.TOXIPROXY_API_PORT}`;
  return {
    api: `http://127.0.0.1:${env.NGINX_HOST_PORT}`,
    /** Cuts or restores the emulator's only way to the server. */
    network: async (on: boolean): Promise<void> => {
      const reply = await fetch(`${toxiproxy}/proxies/edge`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', connection: 'close' },
        body: JSON.stringify({ enabled: on }),
      });
      if (!reply.ok) throw new Error(`toxiproxy: ${reply.status}`);
    },
    /** A point in the nginx access log, on the Docker VM clock. */
    nginxMark: (): number => vmNow(root),
    /** Entries logged at or after the mark; throws if nginx logged nothing since. */
    nginxAfter: (mark: number): NginxEntry[] => {
      const lines = nginxSince(root, mark);
      if (lines.length === 0) throw new Error('perf: nginx logged nothing since the mark');
      return nginxEntries(lines.join('\n'));
    },
  };
};
export type Stack = ReturnType<typeof createStack>;

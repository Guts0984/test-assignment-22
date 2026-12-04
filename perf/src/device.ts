// The emulator through adb. Every timing comes from the device clock (logcat -v epoch).
import { execFileSync, spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { gfxinfo, perfLines, pssMb, type PerfLine } from './parse.ts';
import { sdkEnv } from './sdk.ts';

export const PKG = 'dev.kitty.app';
const env = sdkEnv();

export const adb = (...args: string[]): string =>
  execFileSync('adb', args, { env, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
export const shell = (command: string): string => adb('shell', command);

export const createDevice = () => {
  const logcat = (): string => adb('logcat', '-d', '-v', 'epoch');
  const lines = (): PerfLine[] => perfLines(logcat());

  /** Polls the device log until a perf line matches; returns it. */
  const waitFor = async (
    match: (line: PerfLine) => boolean,
    timeoutMs: number,
    what: string,
  ): Promise<PerfLine> => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const found = lines().find(match);
      if (found) return found;
      await delay(200);
    }
    throw new Error(`perf: no "${what}" in the device log within ${timeoutMs} ms`);
  };

  const pss = (): number | undefined => pssMb(shell(`dumpsys meminfo ${PKG}`));

  /** Samples PSS until stopped; returns the samples in MB. */
  const sampleMemory = (everyMs: number) => {
    const samples: number[] = [];
    let running = true;
    const loop = (async () => {
      while (running) {
        const value = pss();
        if (value !== undefined) samples.push(value);
        await delay(everyMs);
      }
    })();
    return {
      samples,
      stop: async (): Promise<number[]> => {
        running = false;
        await loop;
        return samples;
      },
    };
  };

  return {
    logcat,
    lines,
    waitFor,
    pss,
    sampleMemory,
    clearLog: () => void adb('logcat', '-c'),
    /** The phone's own network: the OS tells the app when it comes back (NetInfo). */
    airplane: (on: boolean) =>
      void shell(`cmd connectivity airplane-mode ${on ? 'enable' : 'disable'}`),
    /** A line in the device log at the device's current time. */
    note: (name: string) => void shell(`log -t KITTY_PERF ${name}`),
    stop: () => void shell(`am force-stop ${PKG}`),
    launch: () => void shell(`am start -n ${PKG}/.MainActivity`),
    link: (url: string) =>
      void adb('shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', `'${url}'`, PKG),
    install: (apk: string) => {
      if (shell('pm list packages').includes(`package:${PKG}\n`)) adb('uninstall', PKG);
      adb('install', apk);
      // Pushes are not measured; the prompt would cover the screen.
      shell(`pm grant ${PKG} android.permission.POST_NOTIFICATIONS`);
    },
    /** A new build over the old one; the app's data (the synced group) stays. */
    update: (apk: string) => void adb('install', '-r', apk),
    resetFrames: () => void shell(`dumpsys gfxinfo ${PKG} reset`),
    frames: () => gfxinfo(shell(`dumpsys gfxinfo ${PKG}`)),
    /**
     * Fast flings run on the device itself. A 60 ms swipe is a full-speed fling (a 40 ms one
     * registers as no move at all); the 0.6 s gap lets the momentum carry before the next touch
     * stops it.
     */
    fling: (direction: 'down' | 'up', count: number) => {
      // Both start inside the list (y 850-2250 on the Pixel 7); above it is the fixed header.
      const [from, to] = direction === 'down' ? [2000, 300] : [900, 2250];
      shell(`for i in $(seq 1 ${count}); do input swipe 540 ${from} 540 ${to} 60; sleep 0.6; done`);
    },
    push: (local: string, remote: string) => {
      shell(`mkdir -p ${remote.slice(0, remote.lastIndexOf('/'))}`);
      adb('push', local, remote);
    },
    model: () => ({
      avd: adb('emu', 'avd', 'name').split('\n')[0]?.trim() ?? '',
      cores: Number(shell('nproc').trim()),
      memKb: Number(/MemTotal:\s*(\d+)/.exec(shell('cat /proc/meminfo'))?.[1] ?? 0),
      sdk: Number(shell('getprop ro.build.version.sdk').trim()),
    }),
  };
};
export type Device = ReturnType<typeof createDevice>;

/** Runs a Maestro flow from perf/flows with variables; throws if it fails. */
export const maestro = (flow: string, vars: Record<string, string>): Promise<void> =>
  new Promise((resolve, reject) => {
    const args = ['test', ...Object.entries(vars).flatMap(([k, v]) => ['-e', `${k}=${v}`]), flow];
    const child = spawn('maestro', args, { env, stdio: ['ignore', 'ignore', 'inherit'] });
    child.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`maestro ${flow}: ${code}`)),
    );
  });

/** Boots the reference AVD headless (infra/emulator/start.mjs) unless a device is attached. */
export const ensureEmulator = (root: string): void => {
  const attached = adb('devices')
    .split('\n')
    .slice(1)
    .some((line) => /\tdevice$/.test(line));
  if (attached) return;
  execFileSync('node', [`${root}/infra/emulator/start.mjs`], { env, stdio: 'inherit' });
};

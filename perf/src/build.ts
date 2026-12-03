// The two release builds `pnpm perf` needs, with one release config:
// - perf: x86_64 for the reference emulator, with the probe, talking through Toxiproxy;
// - size: arm64-v8a, the plain release that a phone would install (process 9).
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { sdkEnv } from './sdk.ts';
import type { PerfEnv } from './env.ts';

export type Apks = { readonly perf: string; readonly size: string };

export const buildApks = (
  root: string,
  env: PerfEnv,
  want: { readonly perf: boolean; readonly size: boolean },
): Apks => {
  const app = join(root, 'apps/mobile');
  const android = join(app, 'android');
  const out = join(root, 'perf/results/tmp/apk');
  const apks = { perf: join(out, 'perf-x86_64.apk'), size: join(out, 'release-arm64.apk') };
  if (!want.perf && !want.size) return apks;
  mkdirSync(out, { recursive: true });
  const base = { ...sdkEnv(), NODE_ENV: 'production' };
  const run = (command: string, args: string[], cwd: string, extra: Record<string, string>) =>
    execFileSync(command, args, { cwd, env: { ...base, ...extra }, stdio: 'inherit' });

  const build = (abi: string, extra: Record<string, string>, target: string) => {
    run('npx', ['expo', 'prebuild', '--platform', 'android', '--no-install'], app, extra);
    // Gradle does not see environment changes: drop the bundle so it is made again.
    rmSync(join(android, 'app/build/generated/assets'), { recursive: true, force: true });
    rmSync(join(android, 'app/build/generated/res'), { recursive: true, force: true });
    run('./gradlew', [':app:assembleRelease', `-PreactNativeArchitectures=${abi}`], android, extra);
    copyFileSync(join(android, 'app/build/outputs/apk/release/app-release.apk'), target);
  };

  if (want.perf) {
    const proxy = `10.0.2.2:${env.TOXIPROXY_HOST_PORT}`;
    build(
      'x86_64',
      {
        EXPO_PUBLIC_APP_ENV: 'perf',
        EXPO_PUBLIC_API_URL: `http://${proxy}`,
        EXPO_PUBLIC_WS_URL: `ws://${proxy}`,
      },
      apks.perf,
    );
  }
  if (want.size) build('arm64-v8a', { EXPO_PUBLIC_APP_ENV: 'release' }, apks.size);
  // The Gradle and Kotlin daemons keep gigabytes; the emulator needs them next.
  run('./gradlew', ['--stop'], android, {});
  return apks;
};

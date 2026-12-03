// pnpm android | android:release | ios | ios:release. Works on Linux and macOS.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { androidEnv } from '../infra/emulator/sdk.mjs';

// Expo inlines EXPO_PUBLIC_* from the environment; they come from the root .env.
if (existsSync(join(import.meta.dirname, '../.env'))) {
  process.loadEnvFile(join(import.meta.dirname, '../.env'));
}

const [platform, variant = 'debug'] = process.argv.slice(2);
const app = join(import.meta.dirname, '../apps/mobile');
const env = {
  ...(platform === 'android' ? androidEnv() : process.env),
  ...(variant === 'release' ? { NODE_ENV: 'production' } : {}),
};
const run = (command, args, cwd = app) =>
  execFileSync(command, args, { cwd, env, stdio: 'inherit' });

if (platform === 'ios') {
  if (process.platform !== 'darwin') throw new Error('iOS builds need macOS (see the CI ios job)');
  run('npx', ['expo', 'run:ios', ...(variant === 'release' ? ['--configuration', 'Release'] : [])]);
} else if (platform === 'android' && variant === 'debug') {
  run('npx', ['expo', 'run:android']);
} else if (platform === 'android') {
  // The same release config for the emulator ABI (perf) and arm64 (size).
  const abi = process.env.ANDROID_ABI ?? 'x86_64';
  run('npx', ['expo', 'prebuild', '--platform', 'android', '--no-install']);
  const android = join(app, 'android');
  run('./gradlew', [':app:assembleRelease', `-PreactNativeArchitectures=${abi}`], android);
  const apk = join(android, 'app/build/outputs/apk/release/app-release.apk');
  process.stdout.write(`APK: ${apk}\n`);
  if (!process.env.SKIP_INSTALL) run('adb', ['install', '-r', apk]);
} else {
  throw new Error('usage: node scripts/mobile.mjs <android|ios> [release]');
}

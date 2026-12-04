// The few things Maestro cannot do itself, per platform.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { androidEnv } from '../../infra/emulator/sdk.mjs';

const android = (root) => {
  const env = androidEnv();
  const adb = (...args) =>
    execFileSync('adb', args, { env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const secondApk = join(root, 'apps/mobile/android/app/build/outputs/apk/second.apk');
  return {
    installSecond: () => adb('install', '-r', secondApk),
    removeSecond: () => {
      if (adb('shell', 'pm', 'list', 'packages').includes('dev.kitty.app.b')) {
        adb('uninstall', 'dev.kitty.app.b');
      }
    },
    // 320 dp wide, the largest system font, dark theme.
    accessibility: (on) => {
      adb('shell', 'wm', 'size', on ? '960x2080' : 'reset');
      adb('shell', 'wm', 'density', on ? '480' : 'reset');
      adb('shell', 'settings', 'put', 'system', 'font_scale', on ? '2.0' : '1.0');
      adb('shell', 'cmd', 'uimode', 'night', on ? 'yes' : 'no');
    },
    clearLogs: () => adb('logcat', '-c'),
    /** The app's own log lines and crashes, for the CI artifact of a failed flow. */
    appLog: () => adb('logcat', '-d', '-v', 'time', '-s', 'ReactNativeJS:V', 'AndroidRuntime:E'),
    assertNoSecretsInLogs: () => {
      const log = adb('logcat', '-d');
      // JSON Web Tokens and the passwords the fixtures generate.
      const leak = /eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}|E2e-[0-9a-f]{16}/.exec(log);
      if (!log.includes('ReactNativeJS')) throw new Error('logcat has no app lines to search');
      if (leak) throw new Error(`a token or password is in logcat (${leak[0].slice(0, 8)}…)`);
      process.stdout.write('ok  no token or password in logcat\n');
    },
  };
};

const ios = (root) => {
  const simctl = (...args) =>
    execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const second = join(root, 'apps/mobile/ios/build/second/Kitty.app');
  return {
    installSecond: () => simctl('install', 'booted', second),
    removeSecond: () => simctl('uninstall', 'booted', 'dev.kitty.app.b'),
    accessibility: (on) => {
      simctl(
        'ui',
        'booted',
        'content_size',
        on ? 'accessibility-extra-extra-extra-large' : 'large',
      );
      simctl('ui', 'booted', 'appearance', on ? 'dark' : 'light');
    },
    clearLogs: () => undefined,
    appLog: () =>
      simctl(
        'spawn',
        'booted',
        'log',
        'show',
        '--last',
        '15m',
        '--style',
        'compact',
        '--predicate',
        'process == "Kitty"',
      ),
    assertNoSecretsInLogs: () => {
      const log = simctl('spawn', 'booted', 'log', 'show', '--last', '30m', '--style', 'compact');
      if (/eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}|E2e-[0-9a-f]{16}/.test(log)) {
        throw new Error('a token or password is in the simulator log');
      }
    },
  };
};

export const createDevice = (platform, root) => {
  if (platform === 'android') return android(root);
  if (platform === 'ios') return ios(root);
  throw new Error('usage: node scripts/e2e/run.mjs <android|ios> [flow numbers]');
};

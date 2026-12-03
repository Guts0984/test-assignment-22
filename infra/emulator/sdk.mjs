// Locates the Android SDK and a JDK on Linux and macOS without hardcoded user paths.
import { existsSync, readdirSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { join } from 'node:path';

const firstExisting = (paths) => paths.find((path) => path && existsSync(path));

export const androidHome = () => {
  const found = firstExisting([
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    platform() === 'darwin'
      ? join(homedir(), 'Library/Android/sdk')
      : join(homedir(), 'Android/Sdk'),
  ]);
  if (!found) throw new Error('Android SDK not found: set ANDROID_HOME');
  return found;
};

export const javaHome = () => {
  if (process.env.JAVA_HOME) return process.env.JAVA_HOME;
  const local = join(homedir(), '.local/jdks');
  const jdk = existsSync(local)
    ? readdirSync(local).find((name) => name.startsWith('jdk-17'))
    : undefined;
  return jdk ? join(local, jdk) : undefined;
};

export const androidEnv = () => {
  const sdk = androidHome();
  const java = javaHome();
  const path = [
    java && join(java, 'bin'),
    join(sdk, 'platform-tools'),
    join(sdk, 'emulator'),
    join(sdk, 'cmdline-tools/latest/bin'),
    process.env.PATH,
  ]
    .filter(Boolean)
    .join(':');
  return { ...process.env, ANDROID_HOME: sdk, ...(java ? { JAVA_HOME: java } : {}), PATH: path };
};

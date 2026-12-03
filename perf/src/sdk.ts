// Android SDK, JDK and Maestro on PATH, on Linux and macOS, without hardcoded user paths.
import { existsSync, readdirSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { join } from 'node:path';

const firstExisting = (paths: readonly (string | undefined)[]): string | undefined =>
  paths.find((path) => path !== undefined && existsSync(path));

export const sdkEnv = (): NodeJS.ProcessEnv => {
  const sdk = firstExisting([
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    join(homedir(), platform() === 'darwin' ? 'Library/Android/sdk' : 'Android/Sdk'),
  ]);
  if (!sdk) throw new Error('Android SDK not found: set ANDROID_HOME');
  const jdks = join(homedir(), '.local/jdks');
  const localJdk = existsSync(jdks)
    ? readdirSync(jdks).find((name) => name.startsWith('jdk-17'))
    : undefined;
  const java = process.env.JAVA_HOME ?? (localJdk ? join(jdks, localJdk) : undefined);
  const path = [
    java && join(java, 'bin'),
    join(sdk, 'platform-tools'),
    join(sdk, 'emulator'),
    join(homedir(), '.maestro/bin'),
    join(homedir(), '.maestro/maestro/bin'),
    process.env.PATH,
  ]
    .filter(Boolean)
    .join(':');
  return { ...process.env, ANDROID_HOME: sdk, ...(java ? { JAVA_HOME: java } : {}), PATH: path };
};

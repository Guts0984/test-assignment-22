// Boots an AVD headless and waits until Android is ready. Usage: node infra/emulator/start.mjs [name] [port]
import { execFileSync, spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { androidEnv } from './sdk.mjs';

const name = process.argv[2] ?? 'kitty_pixel7_api35';
const port = Number(process.argv[3] ?? 5554);
const serial = `emulator-${port}`;
const env = androidEnv();

// Host GPU: guest (software) rendering made the UI lag badly and would distort every frame
// measurement. Set EMULATOR_GPU=guest on a machine without a usable GPU.
const child = spawn(
  'emulator',
  [
    '-avd',
    name,
    '-port',
    String(port),
    '-no-window',
    '-no-audio',
    '-no-boot-anim',
    '-no-snapshot',
    '-gpu',
    process.env.EMULATOR_GPU ?? 'host',
  ],
  { env, detached: true, stdio: 'ignore' },
);
child.unref();

const booted = () => {
  try {
    const out = execFileSync('adb', ['-s', serial, 'shell', 'getprop', 'sys.boot_completed'], {
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out.trim() === '1';
  } catch {
    return false;
  }
};

const deadline = Date.now() + 300_000;
while (!booted()) {
  if (child.exitCode !== null) throw new Error(`emulator exited with code ${child.exitCode}`);
  if (Date.now() > deadline) throw new Error('emulator did not boot within 5 minutes');
  await delay(2_000);
}
console.log(`${serial} is booted`);

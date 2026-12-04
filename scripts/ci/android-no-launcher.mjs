// CI only: switches off the emulator's home-screen app. On a slow CI VM it can stop responding,
// and Android's "isn't responding" dialog then covers the app under test. The e2e flows start
// the app directly and never use the home screen.
//
// Right after a cold boot the home app can still be the first-boot setup wizard
// (com.android.sdksetup). Switching that off leaves the device unprovisioned, without a working
// network, and every sign-in fails with "No connection". So setup is marked done first, and only
// the real launcher, once it is the home app, is switched off.
import { execFileSync } from 'node:child_process';

const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8' }).trim();

const home = () =>
  adb(
    'shell',
    'cmd',
    'package',
    'resolve-activity',
    '--brief',
    '-a',
    'android.intent.action.MAIN',
    '-c',
    'android.intent.category.HOME',
  )
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.includes('/'))
    .at(-1)
    ?.split('/')[0];

adb('shell', 'settings', 'put', 'global', 'device_provisioned', '1');
adb('shell', 'settings', 'put', 'secure', 'user_setup_complete', '1');

const deadline = Date.now() + 60_000;
let found = home();
while ((!found || found === 'android' || /setup/i.test(found)) && Date.now() < deadline) {
  execFileSync('sleep', ['2']);
  found = home();
}

if (!found || found === 'android' || /setup/i.test(found)) {
  process.stdout.write(`android-no-launcher: home app is ${found ?? 'none'}, left alone\n`);
} else {
  adb('shell', 'pm', 'disable-user', '--user', '0', found);
  process.stdout.write(`android-no-launcher: switched off ${found}\n`);
}

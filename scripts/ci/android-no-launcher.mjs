// CI only: switches off the emulator's home-screen app. On a slow CI VM it can stop responding,
// and Android's "isn't responding" dialog then covers the app under test. The e2e flows start
// the app directly and never use the home screen.
import { execFileSync } from 'node:child_process';

const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8' }).trim();

const home = adb(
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

if (!home || home === 'android') {
  process.stdout.write('android-no-launcher: no single home app found, nothing to switch off\n');
} else {
  adb('shell', 'pm', 'disable-user', '--user', '0', home);
  process.stdout.write(`android-no-launcher: switched off ${home}\n`);
}

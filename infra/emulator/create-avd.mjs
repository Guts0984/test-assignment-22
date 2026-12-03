// Creates the reference AVD. Usage: node infra/emulator/create-avd.mjs [name]
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { androidEnv } from './sdk.mjs';

const name = process.argv[2] ?? 'kitty_pixel7_api35';
const abi = process.arch === 'arm64' ? 'arm64-v8a' : 'x86_64';
const image = `system-images;android-35;google_apis;${abi}`;

execFileSync('avdmanager', ['create', 'avd', '-n', name, '-k', image, '-d', 'pixel_7', '--force'], {
  env: androidEnv(),
  input: 'no\n',
  stdio: ['pipe', 'inherit', 'inherit'],
});

const parse = (text) =>
  new Map(
    text
      .split('\n')
      .filter((line) => line.includes('=') && !line.startsWith('#'))
      .map((line) => [
        line.slice(0, line.indexOf('=')).trim(),
        line.slice(line.indexOf('=') + 1).trim(),
      ]),
  );

const target = join(
  process.env.ANDROID_AVD_HOME ?? join(homedir(), '.android/avd'),
  `${name}.avd`,
  'config.ini',
);
const overrides = parse(readFileSync(new URL('./config.ini', import.meta.url), 'utf8'));
const merged = new Map([...parse(readFileSync(target, 'utf8')), ...overrides]);
writeFileSync(target, [...merged].map(([k, v]) => `${k}=${v}`).join('\n') + '\n');
console.log(`AVD ${name} ready (Pixel 7, API 35, ${abi}, 4 cores, 4 GB)`);

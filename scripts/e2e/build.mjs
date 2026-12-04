// Builds the e2e variant: the release config, talking to the server through Toxiproxy, plus
// the second copy used as the other phone.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { androidEnv } from '../../infra/emulator/sdk.mjs';

const root = join(import.meta.dirname, '../..');
process.loadEnvFile(join(root, '.env'));
const [platform] = process.argv.slice(2);
const app = join(root, 'apps/mobile');
const port = process.env.TOXIPROXY_HOST_PORT ?? '18080';
const host = platform === 'android' ? '10.0.2.2' : 'localhost';
const e2e = {
  NODE_ENV: 'production',
  EXPO_PUBLIC_API_URL: `http://${host}:${port}`,
  EXPO_PUBLIC_WS_URL: `ws://${host}:${port}`,
  EXPO_PUBLIC_APP_ENV: 'e2e',
};
const run = (command, args, cwd, env) =>
  execFileSync(command, args, { cwd, env, stdio: 'inherit' });

if (platform === 'android') {
  const env = { ...androidEnv(), ...e2e };
  const abi = process.env.ANDROID_ABI ?? 'x86_64';
  const android = join(app, 'android');
  run('npx', ['expo', 'prebuild', '--platform', 'android', '--no-install'], app, env);
  const assemble = [':app:assembleRelease', `-PreactNativeArchitectures=${abi}`];
  const apks = join(android, 'app/build/outputs/apk');
  run('./gradlew', [...assemble, '-PappIdSuffix=.b'], android, env);
  cpSync(join(apks, 'release/app-release.apk'), join(apks, 'second.apk'));
  run('./gradlew', assemble, android, env);
  if (!process.env.E2E_SKIP_INSTALL) {
    run('adb', ['install', '-r', join(apks, 'release/app-release.apk')], root, env);
  }
} else if (platform === 'ios') {
  const env = { ...process.env, ...e2e };
  const ios = join(app, 'ios');
  // CI keeps the two built apps keyed by the native fingerprint. While no native code changed,
  // only the JS bundle is built again and put into them, as Xcode's bundle step would.
  const cache = process.env.E2E_IOS_CACHE;
  if (cache && existsSync(join(cache, 'first/Kitty.app'))) {
    try {
      repackIos(cache, ios, env);
      run('xcrun', ['simctl', 'install', 'booted', join(ios, 'build/first/Kitty.app')], root, env);
      process.exit(0);
    } catch (error) {
      process.stdout.write(`build: reusing the cached apps failed, building in full: ${error}\n`);
    }
  }
  run('npx', ['expo', 'prebuild', '--platform', 'ios'], app, env);
  // The bundle id is set in the app's own project, never on the xcodebuild command line: a
  // command-line setting applies to every pod target too, so the second copy would rebuild
  // React Native and all pods from scratch. This way it relinks only the app target.
  const project = join(ios, 'Kitty.xcodeproj/project.pbxproj');
  const original = readFileSync(project, 'utf8');
  // Quoted as prebuild writes it, unquoted once CocoaPods has rewritten the project.
  const setting = /PRODUCT_BUNDLE_IDENTIFIER = "?dev\.kitty\.app"?;/g;
  if (!original.match(setting)) throw new Error(`build: the app's bundle id is not in ${project}`);
  try {
    for (const [name, id] of [
      ['first', 'dev.kitty.app'],
      ['second', 'dev.kitty.app.b'],
    ]) {
      writeFileSync(project, original.replace(setting, `PRODUCT_BUNDLE_IDENTIFIER = "${id}";`));
      run(
        'xcodebuild',
        [
          ...['-workspace', 'Kitty.xcworkspace', '-scheme', 'Kitty', '-configuration', 'Release'],
          ...['-sdk', 'iphonesimulator', '-derivedDataPath', 'build/derived', '-quiet'],
        ],
        ios,
        env,
      );
      // Products stay where Xcode puts them: moving them (CONFIGURATION_BUILD_DIR) breaks the
      // module maps of the pods. Each copy of the app is taken out after its build.
      const built = join(ios, 'build/derived/Build/Products/Release-iphonesimulator/Kitty.app');
      rmSync(join(ios, 'build', name), { recursive: true, force: true });
      cpSync(built, join(ios, 'build', name, 'Kitty.app'), { recursive: true });
    }
  } finally {
    writeFileSync(project, original);
  }
  // The compiler of the very Hermes the apps carry, so a reused app gets matching bytecode.
  const hermesc = join(ios, 'Pods/hermes-engine/destroot/bin/hermesc');
  if (cache && existsSync(hermesc)) {
    rmSync(cache, { recursive: true, force: true });
    for (const name of ['first', 'second']) {
      cpSync(join(ios, 'build', name), join(cache, name), { recursive: true });
    }
    cpSync(hermesc, join(cache, 'hermesc'));
  }
  run('xcrun', ['simctl', 'install', 'booted', join(ios, 'build/first/Kitty.app')], root, env);
} else {
  throw new Error('usage: node scripts/e2e/build.mjs <android|ios>');
}

/** The JS bundle and assets of the release build, compiled by the cached Hermes compiler. */
function repackIos(cache, ios, env) {
  const work = mkdtempSync(join(tmpdir(), 'kitty-ios-'));
  try {
    const { main } = JSON.parse(readFileSync(join(app, 'package.json'), 'utf8'));
    const entry = createRequire(join(app, 'package.json')).resolve(main);
    const dest = join(work, 'dest');
    run(
      'npx',
      [
        ...['expo', 'export:embed', '--platform', 'ios', '--dev', 'false', '--reset-cache'],
        ...['--entry-file', entry, '--bundle-output', join(work, 'main.jsbundle')],
        ...['--assets-dest', dest, '--minify', 'false'],
      ],
      app,
      env,
    );
    const bytecode = join(dest, 'main.jsbundle');
    run(
      join(cache, 'hermesc'),
      [
        '-emit-binary',
        '-max-diagnostic-width=80',
        '-O',
        '-out',
        bytecode,
        join(work, 'main.jsbundle'),
      ],
      app,
      env,
    );
    for (const name of ['first', 'second']) {
      const target = join(ios, 'build', name, 'Kitty.app');
      rmSync(join(ios, 'build', name), { recursive: true, force: true });
      cpSync(join(cache, name, 'Kitty.app'), target, { recursive: true });
      cpSync(dest, target, { recursive: true, force: true });
      run(
        'codesign',
        ['--force', '--sign', '-', '--preserve-metadata=identifier,entitlements,flags', target],
        app,
        env,
      );
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

// pnpm perf: makes the data, builds, then measures the 10 processes of the assignment on the
// reference emulator and the Docker Desktop stack. Prints the table, writes
// perf/results/latest.json and exits non-zero if any budget is missed or could not be measured.
// Options for checking one optimization quickly:
//   --only=4          measure only these processes (the APKs they need are built, no others)
//   --skip-build      reuse the APKs in perf/results/tmp/apk
//   --keep-install    keep the phone's synced data and the last generated group: the new perf
//                     APK is installed over the old one (adb install -r keeps app data)
//   --leak-minutes=10 length of process 8
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createDb } from '@kitty/db/client';
import { createStorage } from '@kitty/db/storage';
import { buildApks } from './build.ts';
import { generate, generateLoadGroups, newId, PERF_PASSWORD, type PerfWorld } from './datagen.ts';
import { createDevice, ensureEmulator } from './device.ts';
import { loadEnv } from './env.ts';
import { exitCode, judge, table, type Metric } from './report.ts';
import type { Context } from './scenarios/context.ts';
import { metric } from './scenarios/context.ts';
import { coldStart, firstSync, openGroup } from './scenarios/phone-start.ts';
import {
  addExpense,
  catchUp,
  goldenOnHermes,
  leaks,
  receipt,
  scroll,
} from './scenarios/phone-use.ts';
import { serverLoad } from './scenarios/server.ts';
import { size } from './scenarios/size.ts';
import { createStack } from './stack.ts';

const root = join(import.meta.dirname, '../..');
const env = loadEnv();
const args = process.argv.slice(2);
const option = (name: string): string | undefined =>
  args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const only = option('only')?.split(',').map(Number);
const wanted = (n: number): boolean => !only || only.includes(n);
const log = (line: string): void => void process.stdout.write(`${line}\n`);

const stack = createStack(env, root);
if (!(await fetch(`${stack.api}/health`)).ok)
  throw new Error('perf: start the stack with pnpm stack:loose');

const metrics: Metric[] = [];
/** A process that throws is recorded as not measured, never as a pass. */
const measure = async (process: number, name: string, run: () => Promise<Metric | Metric[]>) => {
  if (!wanted(process)) return;
  try {
    const result = await run();
    metrics.push(...(Array.isArray(result) ? result : [result]));
  } catch (error) {
    log(`process ${process} failed: ${String(error)}`);
    metrics.push({
      ...metric(process, name, '', 'max', 0, []),
      pending: `error: ${String(error).slice(0, 80)}`,
    });
  }
};

const db = createDb(env.DATABASE_URL);
const storage = createStorage({
  endpoint: env.S3_ENDPOINT,
  region: env.S3_REGION,
  bucket: env.S3_BUCKET,
  accessKey: env.MINIO_ROOT_USER,
  secretKey: env.MINIO_ROOT_PASSWORD,
});
const keep = args.includes('--keep-install');
const worldFile = join(root, 'perf/results/tmp/world.json');
const base: PerfWorld = keep
  ? (JSON.parse(readFileSync(worldFile, 'utf8')) as PerfWorld)
  : await (async () => {
      const t0 = performance.now();
      const made = await generate({ db, now: () => new Date(), newId, putReceipt: storage.put });
      const seconds = (performance.now() - t0) / 1000;
      log(`data: group "${made.name}" in ${seconds.toFixed(1)} s`);
      metrics.push(
        metric(0, 'Data generation (20 people, 5 000 expenses, 50 receipts)', 's', 'max', 10, [
          seconds,
        ]),
      );
      return made;
    })();
// Process 10's own small groups, made outside process 0's clock.
const world: PerfWorld =
  base.loadGroups || !wanted(10)
    ? base
    : { ...base, loadGroups: await generateLoadGroups({ db, newId }, base.userIds) };
mkdirSync(join(root, 'perf/results/tmp'), { recursive: true });
writeFileSync(worldFile, JSON.stringify(world));
await db.$disconnect();

// Builds first, emulator second: Docker, the emulator and Gradle together do not fit in the
// memory of a 16-20 GB laptop.
const phone = [1, 2, 3, 4, 5, 6, 7, 8].some(wanted);
const apks = buildApks(root, env, {
  perf: phone && !args.includes('--skip-build'),
  size: wanted(9) && !args.includes('--skip-build'),
});
ensureEmulator(root);
const device = createDevice();
const model = device.model();
log(
  `device: ${model.avd}, ${model.cores} cores, ${Math.round(model.memKb / 1024)} MB, API ${model.sdk}`,
);
if (model.cores !== 4 || model.sdk !== 35)
  throw new Error('perf: needs the reference AVD (infra/emulator)');
const ctx: Context = {
  device,
  stack,
  root,
  groupId: world.groupId,
  groupName: world.name,
  email: world.email,
  password: PERF_PASSWORD,
  apks,
  log,
};

await measure(9, 'Size', async () => size(apks.size));
// Process 5 installs and signs in; the later phone processes use what it synced.
if (phone && keep) device.update(apks.perf);
else if (phone && wanted(5)) await measure(5, 'First sync', () => firstSync(ctx, 3));
// The other phone processes need the fresh install and the synced group even when 5 is not wanted.
else if (phone) await firstSync(ctx, 1);
let golden: number | undefined;
if (phone)
  golden = await goldenOnHermes(ctx).catch((error: unknown) => (log(String(error)), undefined));
await measure(1, 'Cold start', () => coldStart(ctx, 10));
await measure(2, 'Open group', () => openGroup(ctx, 10));
await measure(3, 'Scroll', () => scroll(ctx));
await measure(4, 'Add expense', () => addExpense(ctx, 10));
await measure(6, 'Catch up', () => catchUp(ctx, 3));
await measure(7, 'Receipt', () => receipt(ctx, 5));
await measure(8, 'Leaks', () => leaks(ctx, Number(option('leak-minutes') ?? 10)));
await stack.network(true);
await measure(10, 'Sync server', () =>
  serverLoad({
    api: stack.api,
    groups: world.loadGroups ?? [],
    emails: world.emails,
    userIds: world.userIds,
    password: PERF_PASSWORD,
    devices: 200,
    rounds: 5,
    log,
  }),
);

const rows = metrics.sort((a, b) => a.process - b.process).map(judge);
log(`\n${table(rows)}`);
log(
  golden === undefined
    ? 'golden vectors on Hermes: not run'
    : `golden vectors on Hermes: ${golden} groups match the server`,
);
const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
  cwd: root,
  encoding: 'utf8',
}).trim();
const result = {
  at: new Date().toISOString(),
  commit,
  device: model,
  golden,
  rows: rows.map(({ samples, ...rest }) => ({ ...rest, n: samples.length })),
};
const dir = join(root, 'perf/results');
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, 'latest.json'), `${JSON.stringify(result, null, 2)}\n`);
// Exit explicitly: after the last scenario an idle handle kept the process alive for minutes.
process.exit(only ? exitCode(rows) : golden === undefined ? 1 : exitCode(rows));

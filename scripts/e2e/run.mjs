// pnpm e2e:android | e2e:ios [flow numbers]. Needs `pnpm stack:loose` (or the native stack)
// and an installed e2e build (pnpm e2e:build:android) on a booted emulator or simulator.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { createWorld } from './fixtures.mjs';
import { createDevice } from './device.mjs';

const root = join(import.meta.dirname, '../..');
process.loadEnvFile(join(root, '.env'));
const api = `http://localhost:${process.env.NGINX_HOST_PORT ?? '8080'}`;
const toxiproxy = `http://localhost:${process.env.TOXIPROXY_API_PORT ?? '8474'}`;
const [platform, ...only] = process.argv.slice(2);
const device = createDevice(platform, root);
const APP_ID = 'dev.kitty.app';
const APP_ID_B = 'dev.kitty.app.b';
const shots = join(root, 'docs/a11y');
const out = join(root, 'perf/results/tmp/e2e');

const maestro = (flow, vars, outputDir) => {
  const env = Object.entries({ APP_ID, APP_ID_B, TOXIPROXY_URL: toxiproxy, ...vars });
  execFileSync(
    'maestro',
    [
      'test',
      ...(outputDir ? ['--test-output-dir', outputDir] : []),
      ...env.flatMap(([k, v]) => ['-e', `${k}=${v}`]),
      join(root, '.maestro', flow),
    ],
    { cwd: out, stdio: 'inherit' },
  );
};
const keepScreenshots = (from) => {
  mkdirSync(shots, { recursive: true });
  for (const file of readdirSync(from, { recursive: true })) {
    const name = basename(file);
    if (/^a11y-.*\.png$/.test(name)) copyFileSync(join(from, file), join(shots, name));
  }
};
const vars = (world, who = 0) => ({
  RUN: world.run,
  EMAIL: world.people[who].email,
  PASSWORD: world.people[who].password,
});

const flows = {
  1: async () => {
    const world = await createWorld(api, ['Anya']);
    const guest = await createWorld(api, ['Boris']);
    maestro('01-invite-cold.yaml', {
      ...vars(guest),
      RUN: world.run,
      INVITE_CODE: world.inviteCode,
    });
  },
  4: async () => {
    const world = await createWorld(api, ['Anya', 'Boris', 'Vera']);
    maestro('04-split-settle.yaml', vars(world));
  },
  5: async () => {
    const world = await createWorld(api, ['Anya', 'Boris']);
    const expenseId = await world.addExpense('Museum', 4200);
    maestro('05-push-cold.yaml', {
      ...vars(world, 1),
      EXPENSE_LINK: `kitty://group/${world.groupId}/expense/${expenseId}`,
    });
  },
  6: async () => {
    const world = await createWorld(api, ['Anya', 'Boris', 'Vera']);
    await world.addExpense('A dinner with a rather long title', 123_456_789);
    device.accessibility(true);
    try {
      maestro('06-a11y-theme.yaml', vars(world), join(out, 'a11y'));
      keepScreenshots(join(out, 'a11y'));
    } finally {
      device.accessibility(false);
    }
  },
  2: async () => {
    const world = await createWorld(api, ['Anya', 'Boris']);
    maestro('02-offline-three-expenses.yaml', vars(world));
    device.installSecond();
    maestro('lib/second-phone-verify.yaml', { ...vars(world, 1), APP_ID: APP_ID_B });
  },
  3: async () => {
    const world = await createWorld(api, ['Anya', 'Boris']);
    await world.addExpense('Hotel', 10_000);
    device.installSecond();
    maestro('03-conflict.yaml', {
      ...vars(world),
      EMAIL_B: world.people[1].email,
      PASSWORD_B: world.people[1].password,
    });
  },
};

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
// Deep links must reach one app only, so the flows that use them run before the second copy.
device.removeSecond();
device.clearLogs();
// On iOS, flow 06 (not one of the assignment's e2e flows), flow 02 (Maestro's addMedia times
// out on the CI Mac) and flow 03 run on Android only: plan.md A81, A82, A83.
const all = platform === 'ios' ? ['1', '4', '5'] : ['1', '4', '5', '6', '2', '3'];
const wanted = only.length > 0 ? only : all;
try {
  for (const id of wanted) {
    process.stdout.write(`\n=== flow ${id}\n`);
    try {
      await flows[id]();
    } catch (error) {
      // Uploaded with the Maestro results: what the app logged before the flow failed.
      const logs = join(homedir(), '.maestro', 'tests');
      mkdirSync(logs, { recursive: true });
      writeFileSync(join(logs, `device-flow-${id}.log`), device.appLog());
      throw error;
    }
  }
} finally {
  await fetch(`${toxiproxy}/proxies/edge`, {
    method: 'POST',
    headers: { connection: 'close' },
    body: JSON.stringify({ enabled: true }),
  });
}
// Android only for now: plan.md A84.
if (platform === 'android') device.assertNoSecretsInLogs();

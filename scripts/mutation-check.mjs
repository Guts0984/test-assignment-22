// Proves the security and correctness tests can fail: switches one protection off, runs the
// matching tests, expects a failed test, and restores the file. Usage: pnpm mutation-check
// (needs `pnpm services`).
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { stripVTControlCharacters } from 'node:util';

const api = (file) => ({ pkg: '@kitty/api', files: [`test/adversarial/${file}`] });
const migration = 'packages/db/prisma/migrations/0001_init/migration.sql';

const mutations = [
  {
    name: 'group membership guard',
    file: 'apps/api/src/modules/groups/member.guard.ts',
    from: "if (access === 'unknown') throw",
    to: "if (access !== 'unknown') return true;\n    return true;\n    if (access === 'unknown') throw",
    tests: api('access.adv.test.ts'),
  },
  {
    name: 'zod validator: amounts must be integers',
    file: 'packages/shared/src/schemas/common.ts',
    from: 'z.number().int().positive()',
    to: 'z.number().positive()',
    build: '@kitty/shared',
    tests: api('input.adv.test.ts'),
  },
  {
    name: 'idempotency key unique constraint',
    file: migration,
    from: 'CONSTRAINT "processed_mutations_pkey" PRIMARY KEY ("mutation_id")',
    to: 'CONSTRAINT "processed_mutations_pkey" CHECK (true)',
    tests: api('exactly-once.adv.test.ts'),
  },
  {
    name: 'per-field version check (same-field conflict)',
    file: 'packages/shared/src/sync/merge.ts',
    from: 'return stamp !== undefined && stamp.v',
    to: 'return stamp !== undefined && stamp.v < 0 && stamp.v',
    build: '@kitty/shared',
    tests: api('money-sync.adv.test.ts'),
  },
  {
    name: 'forged version check',
    file: 'apps/api/src/modules/sync/domain/expense-mutations.ts',
    from: "return rejected('VERSION_INVALID');",
    to: 'void 0;',
    tests: api('money-sync.adv.test.ts'),
  },
  {
    name: 'refresh token reuse detection',
    file: 'apps/api/src/modules/auth/domain/refresh.ts',
    from: "if (!token.rotatedAt) return 'rotate';",
    to: "if (token) return 'rotate';",
    tests: api('tokens.adv.test.ts'),
  },
  {
    name: 'push delivery unique constraint',
    file: migration,
    from: 'CONSTRAINT "push_deliveries_pkey" PRIMARY KEY ("event_id","device_id")',
    to: 'CONSTRAINT "push_deliveries_pkey" CHECK (true)',
    tests: { pkg: '@kitty/worker', files: ['test/push.adv.test.ts', 'test/jobs.adv.test.ts'] },
  },
  {
    name: 'rate limiter',
    file: 'apps/api/src/common/rate-limit/rate-limit.guard.ts',
    from: 'if (!name) return true;',
    to: 'if (this) return true;',
    tests: api('ratelimit.adv.test.ts'),
  },
  {
    name: 'known-device exemption from the per-email login limit',
    file: 'apps/api/src/common/rate-limit/policies.ts',
    from: 'skip: () => knownDevice(email, deviceId),',
    to: 'skip: async () => false,',
    tests: api('ratelimit.adv.test.ts'),
  },
  {
    name: 'device id takeover guard',
    file: 'apps/api/src/modules/auth/auth.service.ts',
    from: "if (busy) throw apiError('DEVICE_IN_USE');",
    to: 'void busy;',
    tests: api('tokens.adv.test.ts'),
  },
  {
    name: 'access token revocation check',
    file: 'apps/api/src/modules/auth/domain/access-token.ts',
    from: 'if (ended !== undefined && parsed.ims < ended) return undefined;',
    to: 'void ended;',
    tests: api('tokens.adv.test.ts'),
  },
  {
    name: 'least recently tried pending rates first',
    file: 'packages/db/src/fx.ts',
    from: 'ORDER BY e.rate_tried_at ASC NULLS FIRST, e.id',
    to: 'ORDER BY e.id',
    build: '@kitty/db',
    tests: api('money-sync.adv.test.ts'),
  },
];

const pnpm = (args) => spawnSync('pnpm', args, { encoding: 'utf8' });
const build = (name) => {
  const result = pnpm(['--filter', name, 'build']);
  if (result.status !== 0) throw new Error(`build of ${name} failed:\n${result.stdout}`);
};

const only = process.argv[2];
const rows = [];
for (const m of mutations.filter((x) => !only || x.name.includes(only))) {
  const original = readFileSync(m.file, 'utf8');
  if (original.split(m.from).length !== 2) throw new Error(`${m.name}: "${m.from}" not unique`);
  try {
    writeFileSync(m.file, original.replace(m.from, m.to));
    if (m.build) build(m.build);
    const run = pnpm([
      '--filter',
      m.tests.pkg,
      'exec',
      'vitest',
      'run',
      '-c',
      'vitest.int.config.mts',
      ...m.tests.files,
    ]);
    const output = stripVTControlCharacters(`${run.stdout}${run.stderr}`);
    const failed = /Tests\s+(\d+) failed/.exec(output)?.[1];
    rows.push({ name: m.name, failed: Number(failed ?? 0), files: m.tests.files.join(', ') });
    console.log(`${failed ? 'caught  ' : 'SURVIVED'} ${m.name}: ${failed ?? 0} failed tests`);
  } finally {
    writeFileSync(m.file, original);
    if (m.build) build(m.build);
  }
}
if (rows.some((r) => r.failed === 0)) process.exit(1);

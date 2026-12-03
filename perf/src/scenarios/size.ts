// Process 9: the arm64 release APK and the Hermes bundle inside it.
import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import type { Metric } from '../report.ts';
import { metric } from './context.ts';

/** Budgets are decimal megabytes (1 MB = 1 000 000 bytes), the stricter reading. */
export const size = (apk: string): Metric[] => {
  const listing = execFileSync('unzip', ['-l', apk], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const bundle = /^\s*(\d+)\s+\S+\s+\S+\s+assets\/index\.android\.bundle\s*$/m.exec(listing)?.[1];
  if (bundle === undefined) throw new Error('perf: no Hermes bundle in the APK');
  return [
    metric(9, 'Size: APK (arm64)', 'MB', 'max', 30, [statSync(apk).size / 1_000_000]),
    metric(9, 'Size: Hermes bundle', 'MB', 'max', 4, [Number(bundle) / 1_000_000]),
  ];
};

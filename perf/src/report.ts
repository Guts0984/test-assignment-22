// Turns samples into the table `pnpm perf` prints, and decides the exit code. A process with
// no samples is never a pass: it shows as pending with the reason.
export type Metric = {
  readonly process: number;
  readonly name: string;
  readonly unit: string;
  readonly budget: number;
  /** 'max': the value must stay under the budget. 'min': it must reach it (FPS). */
  readonly kind: 'max' | 'min';
  readonly samples: readonly number[];
  readonly pending?: string;
};

export type Row = Metric & {
  readonly p50: number | null;
  readonly p95: number | null;
  readonly result: 'pass' | 'FAIL' | 'pending';
};

/** Nearest-rank percentile: always one of the measured values, never an interpolation. */
export const percentile = (samples: readonly number[], p: number): number | null => {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)] ?? null;
};

export const judge = (metric: Metric): Row => {
  const p50 = percentile(metric.samples, 50);
  // For a floor (FPS) the bad tail is the low one.
  const p95 = percentile(metric.samples, metric.kind === 'max' ? 95 : 5);
  if (p95 === null) return { ...metric, p50, p95, result: 'pending' };
  const ok = metric.kind === 'max' ? p95 <= metric.budget : p95 >= metric.budget;
  return { ...metric, p50, p95, result: ok ? 'pass' : 'FAIL' };
};

export const exitCode = (rows: readonly Row[]): number =>
  rows.every((row) => row.result === 'pass') ? 0 : 1;

const number = (value: number | null): string =>
  value === null ? '—' : String(Math.round(value * 10) / 10);

export const table = (rows: readonly Row[]): string =>
  [
    '| # | Process | p50 | p95 | Budget | Result |',
    '| --- | --- | --- | --- | --- | --- |',
    ...rows.map((r) => {
      const budget = `${r.kind === 'max' ? '≤' : '≥'} ${r.budget} ${r.unit}`;
      const result = r.pending && r.result === 'pending' ? `pending: ${r.pending}` : r.result;
      return `| ${r.process} | ${r.name} | ${number(r.p50)} | ${number(r.p95)} | ${budget} | ${result} |`;
    }),
  ].join('\n');

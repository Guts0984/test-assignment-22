import { describe, expect, it } from 'vitest';
import { exitCode, judge, percentile, table, type Metric } from '../src/report.ts';

const metric = (samples: number[], kind: 'max' | 'min' = 'max'): Metric => ({
  process: 1,
  name: 'x',
  unit: 'ms',
  budget: 100,
  kind,
  samples,
});

describe('report', () => {
  it('takes percentiles from measured values', () => {
    expect(percentile([5, 1, 4, 2, 3], 50)).toBe(3);
    expect(percentile([5, 1, 4, 2, 3], 95)).toBe(5);
    expect(percentile([], 95)).toBeNull();
  });

  it('fails a ceiling on its slow tail and a floor on its low tail', () => {
    const slow = [...Array<number>(18).fill(50), 150, 150];
    expect(judge(metric(slow)).result).toBe('FAIL');
    expect(judge(metric([100])).result).toBe('pass');
    expect(judge(metric([120, 130, 40], 'min')).result).toBe('FAIL');
    expect(judge(metric([100, 101], 'min')).result).toBe('pass');
  });

  it('exits non-zero for a failed budget and for anything not measured', () => {
    expect(exitCode([judge(metric([10]))])).toBe(0);
    expect(exitCode([judge(metric([10])), judge(metric([101]))])).toBe(1);
    const pending = judge({ ...metric([]), pending: 'no emulator' });
    expect(exitCode([pending])).toBe(1);
    expect(table([pending])).toContain('pending: no emulator');
  });
});

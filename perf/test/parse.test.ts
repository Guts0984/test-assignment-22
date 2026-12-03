import { describe, expect, it } from 'vitest';
import {
  gfxinfo,
  jsFps,
  launchTimes,
  median,
  nginxEntries,
  perfLines,
  pssMb,
} from '../src/parse.ts';

const logcat = [
  '1733245678.100  1234  1250 I ActivityTaskManager: START u0 {act=android.intent.action.MAIN flg=0x10000000 cmp=dev.kitty.app/.MainActivity} from uid 2000',
  '1733245679.350  4321  4400 I ReactNativeJS: KITTY_PERF groups-ready',
  '1733245680.000  4321  4400 I ReactNativeJS: KITTY_PERF js-frames frames=58 ms=1000 maxGapMs=40 blankMaxMs=0',
  '1733245681.000  4321  4400 I ReactNativeJS: KITTY_PERF js-frames frames=30 ms=1000 maxGapMs=120 blankMaxMs=150',
  '1733245681.500  9999  9999 I KITTY_PERF: net-up',
  '1733245681.600  4321  4400 W ReactNativeJS: something else',
].join('\n');

describe('logcat', () => {
  it('reads perf lines with their device time and fields', () => {
    const lines = perfLines(logcat);
    expect(lines.map((l) => l.name)).toEqual(['groups-ready', 'js-frames', 'js-frames', 'net-up']);
    expect(lines[0]?.at).toBe(1_733_245_679_350);
    expect(lines[1]?.fields).toEqual({ frames: '58', ms: '1000', maxGapMs: '40', blankMaxMs: '0' });
  });

  it('finds the launch of the package only', () => {
    expect(launchTimes(logcat, 'dev.kitty.app')).toEqual([1_733_245_678_100]);
    expect(launchTimes(logcat, 'dev.other')).toEqual([]);
  });

  it('averages JS FPS over whole windows and keeps the worst gap and blank', () => {
    const lines = perfLines(logcat);
    expect(jsFps(lines, 0, Number.MAX_SAFE_INTEGER)).toEqual({
      windows: 2,
      fps: 44,
      maxGapMs: 120,
      blankMaxMs: 150,
    });
    expect(jsFps(lines, 0, 1).fps).toBeUndefined();
  });
});

describe('stack and dumpsys', () => {
  it('reads method, path, status and bytes from the nginx log', () => {
    const log = 'nginx-1  | 192.168.65.1 "POST /sync/pull" 200 312345 0.120 172.18.0.5:3000';
    expect(nginxEntries(log)).toEqual([
      { method: 'POST', path: '/sync/pull', status: 200, bytes: 312_345 },
    ]);
  });

  it('reads frames and the longest used histogram bucket', () => {
    const dump =
      'Total frames rendered: 1200\nJanky frames: 12 (1.00%)\nHISTOGRAM: 5ms=100 6ms=900 150ms=1 200ms=0';
    expect(gfxinfo(dump)).toEqual({ frames: 1200, jankyFrames: 12, maxFrameMs: 150 });
  });

  it('reads TOTAL PSS in MB in both dumpsys layouts', () => {
    expect(pssMb('  TOTAL PSS:   204800   TOTAL RSS: 1')).toBe(200);
    expect(pssMb('        TOTAL   102400    5000')).toBe(100);
    expect(pssMb('nothing')).toBeUndefined();
  });

  it('takes the middle value', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
  });
});

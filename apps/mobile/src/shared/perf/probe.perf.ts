// Perf builds only (EXPO_PUBLIC_APP_ENV=perf): marks, the JS frame counter and blank rows,
// written to logcat for `pnpm perf`. Metro replaces this file with probe.noop.ts elsewhere.
import { env } from '../config/env';
import { logger } from '../lib/logger';
import type { Probe, Visible } from './types';

const enabled = env.appEnv === 'perf';
const started = new Map<string, number>();
const logged = new Set<string>();
const shown = new Map<number, number>();
let visible: Visible | undefined;
let blankSince: number | undefined;
let blankMax = 0;
let edge: 'top' | 'end' | undefined;

const event: Probe['event'] = (name, fields = {}) => {
  if (!enabled) return;
  const pairs = Object.entries(fields).map(([k, v]) => `${k}=${v}`);
  logger.perf([name, ...pairs].join(' '));
};

const checkBlank = (): void => {
  if (!visible) return;
  let missing = false;
  for (let i = visible.startIndex; i <= visible.endIndex && !missing; i += 1) {
    missing = !shown.get(i);
  }
  const now = performance.now();
  if (missing && blankSince === undefined) blankSince = now;
  if (!missing && blankSince !== undefined) {
    blankMax = Math.max(blankMax, now - blankSince);
    blankSince = undefined;
  }
};

export const perf: Probe = {
  enabled,
  event,
  once: (name) => {
    if (logged.has(name)) return;
    logged.add(name);
    event(name);
  },
  start: (name) => {
    if (enabled) started.set(name, performance.now());
  },
  end: (name) => {
    const t0 = started.get(name);
    if (t0 === undefined) return;
    started.delete(name);
    event(name, { ms: Math.round((performance.now() - t0) * 10) / 10 });
  },
  running: (name) => started.has(name),
  startFrameCounter: () => {
    if (!enabled) return () => undefined;
    let frames = 0;
    let maxGap = 0;
    let last = performance.now();
    let windowStart = last;
    let handle = 0;
    const tick = (): void => {
      const now = performance.now();
      frames += 1;
      maxGap = Math.max(maxGap, now - last);
      last = now;
      if (now - windowStart >= 1_000) {
        // A blank that is still open counts up to now.
        const blank = blankSince === undefined ? blankMax : Math.max(blankMax, now - blankSince);
        event('js-frames', {
          frames,
          ms: Math.round(now - windowStart),
          maxGapMs: Math.round(maxGap),
          blankMaxMs: Math.round(blank),
        });
        frames = 0;
        maxGap = 0;
        blankMax = 0;
        windowStart = now;
      }
      handle = requestAnimationFrame(tick);
    };
    handle = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(handle);
  },
  rowShown: (index) => {
    if (!enabled) return () => undefined;
    shown.set(index, (shown.get(index) ?? 0) + 1);
    checkBlank();
    return () => {
      const count = (shown.get(index) ?? 1) - 1;
      if (count > 0) shown.set(index, count);
      else shown.delete(index);
    };
  },
  listScrolled: (next, total) => {
    if (!enabled) return;
    visible = next;
    checkBlank();
    const at = next.endIndex >= total - 1 ? 'end' : next.startIndex === 0 ? 'top' : undefined;
    if (at && at !== edge) event('list-edge', { at });
    edge = at ?? edge;
  },
};

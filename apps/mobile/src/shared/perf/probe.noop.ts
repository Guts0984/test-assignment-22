// Release, e2e and development builds: Metro resolves `./probe.perf` to this file.
import type { Probe } from './types';

const nothing = (): void => undefined;

export const perf: Probe = {
  enabled: false,
  event: nothing,
  once: nothing,
  start: nothing,
  end: nothing,
  running: () => false,
  startFrameCounter: () => nothing,
  rowShown: () => nothing,
  listScrolled: nothing,
};

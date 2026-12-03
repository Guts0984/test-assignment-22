// Every build but perf: perf links are ordinary unknown links.
import type { PerfCommands } from './types';

export const perfCommands: PerfCommands = {
  attach: () => undefined,
  run: () => undefined,
};

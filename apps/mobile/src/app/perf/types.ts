import type { Services } from '@/shared/model/services';

/** Runs a `kitty://perf/<command>` link in perf builds; returns the screen to show. */
export type PerfCommands = {
  readonly attach: (services: Services) => void;
  readonly run: (link: string) => string | undefined;
};

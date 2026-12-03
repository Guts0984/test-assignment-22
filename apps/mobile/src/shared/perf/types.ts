export type Visible = { readonly startIndex: number; readonly endIndex: number };

/** What `pnpm perf` reads from the device log. Every method is a no-op outside perf builds. */
export type Probe = {
  readonly enabled: boolean;
  /** Logs `KITTY_PERF <name> k=v…`. */
  readonly event: (name: string, fields?: Readonly<Record<string, string | number>>) => void;
  /** Logs the event at its first call in this process only. */
  readonly once: (name: string) => void;
  /** Starts a stopwatch; `end` logs `<name> ms=…` and clears it. */
  readonly start: (name: string) => void;
  readonly end: (name: string) => void;
  readonly running: (name: string) => boolean;
  /** Counts JS frames and logs one line per second; returns a stop function. */
  readonly startFrameCounter: () => () => void;
  /** A list row was committed for this index; the returned function un-commits it. */
  readonly rowShown: (index: number) => () => void;
  /** The list scrolled: rows it shows that are not committed yet count as blank. */
  readonly listScrolled: (visible: Visible, total: number) => void;
};

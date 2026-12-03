/** The worker has no HTTP port; the container healthcheck reads this file's age. */
export const createHeartbeat = (deps: {
  write: (path: string, content: string) => void;
  now: () => number;
  path: string;
}) => ({
  beat: (): void => deps.write(deps.path, String(deps.now())),
});

export const isAlive = (content: string, now: number, maxAgeMs: number): boolean => {
  const written = Number(content);
  return Number.isInteger(written) && written > 0 && now - written <= maxAgeMs;
};

/** Real time plus an offset the test moves, so nothing ever sleeps to expire something. */
export const createClock = () => {
  let offset = 0;
  return {
    now: (): Date => new Date(Date.now() + offset),
    advance: (ms: number): void => {
      offset += ms;
    },
  };
};
export type Clock = ReturnType<typeof createClock>;

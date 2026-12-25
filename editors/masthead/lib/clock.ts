/** The newsroom's clock. Everything that counts down reads this one. */

export interface Clock {
  now: () => number;
  /** Calls back whenever a new second begins. */
  subscribe: (onTick: () => void) => () => void;
}

/** A little later than the full second, so that it has surely begun. */
const LATE = 5;

/** `offset` is the server's clock minus this device's, in milliseconds. */
export function createClock(offset: number): Clock {
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const now = () => Date.now() + offset;

  function next() {
    timer = setTimeout(tick, 1000 - (now() % 1000) + LATE);
  }
  function tick() {
    next();
    for (const listener of listeners) listener();
  }
  return {
    now,
    subscribe(onTick) {
      if (listeners.size === 0) next();
      listeners.add(onTick);
      return () => {
        listeners.delete(onTick);
        if (listeners.size === 0) clearTimeout(timer);
      };
    },
  };
}

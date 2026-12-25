/** The newsroom's clock. Everything that counts down reads this one. */

export interface Clock {
  now: () => number;
  /** Calls back whenever a new second begins. */
  subscribe: (onTick: () => void) => () => void;
}

/** A little later than the full second, so that it has surely begun. */
const LATE = 5;
/** From here on, somebody has set the device's clock, or it has slept. */
const JUMP = 2000;

/**
 * `offset` is the server's clock minus this device's, in milliseconds.
 *
 * It runs on the time since the page was opened, which nobody can set. If the
 * device's own clock goes back, that is a correction, and doesn't count. If it
 * goes ahead, the computer has probably slept, during which the other one can
 * stand still, so it follows. Either way `onJump` is called, to ask the server.
 */
export function createClock(offset: number, onJump?: () => void): Clock {
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Add the time since the page was opened to get the server's. */
  let start = Date.now() + offset - performance.now();
  /** By how much the device's clock is behind since it was set back. */
  let behind = 0;

  function now() {
    const steady = start + performance.now();
    const ahead = Date.now() + offset - steady - behind;
    if (Math.abs(ahead) <= JUMP) return Math.round(steady);
    if (ahead > 0) start += ahead;
    else behind += ahead;
    // Not while something is being drawn.
    if (onJump) queueMicrotask(onJump);
    return Math.round(start + performance.now());
  }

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

/**
 * A limit for something that costs memory, over all posts. Posts take turns, so
 * one with a slow server or many images holds up no other for long.
 */
export function createTurns(most: number) {
  /** What waits, by its post. The first one has waited longest. */
  const lines = new Map<string, (() => void)[]>();
  const running = new Map<string, number>();
  const countOf = (key: string) => running.get(key) ?? 0;
  const count = (key: string, by: number) => {
    const now = countOf(key) + by;
    if (now === 0) running.delete(key);
    else running.set(key, now);
  };
  let busy = 0;

  function goOn(): void {
    while (busy < most && lines.size > 0) {
      // Whoever has the least of it. Of those, whoever has waited longest.
      const key = [...lines.keys()].reduce((first, other) =>
        countOf(other) < countOf(first) ? other : first,
      );
      const line = lines.get(key)!;
      const go = line.shift()!;
      lines.delete(key);
      if (line.length > 0) lines.set(key, line);
      busy++;
      count(key, 1);
      go();
    }
  }

  /** Runs the task once it is its post's turn. */
  return async function inTurn<T>(
    key: string,
    task: () => Promise<T>,
  ): Promise<T> {
    await new Promise<void>((go) => {
      lines.set(key, [...(lines.get(key) ?? []), go]);
      goOn();
    });
    try {
      return await task();
    } finally {
      busy--;
      count(key, -1);
      goOn();
    }
  };
}

export type InTurn = ReturnType<typeof createTurns>;

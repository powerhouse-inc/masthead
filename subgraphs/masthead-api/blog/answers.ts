/**
 * How many files go out at once, and what of them is in memory. A reader can
 * stop reading at any time and stay connected, and must not cost more than a
 * connection by that.
 */

export interface AnswerLimits {
  /** How many files go out at once. */
  most: number;
  /** After which one that stands still makes room for somebody else. */
  stalled: number;
  /** After which it ends in any case. Both in milliseconds. */
  idle: number;
}

export interface Answer {
  /** The reader has taken something. */
  moved: () => void;
  end: () => void;
}

export function createAnswers({ most, stalled, idle }: AnswerLimits) {
  interface Going {
    movedAt: number;
    close: () => void;
  }
  const all = new Set<Going>();

  /** Closes the one that has stood still the longest, if that is long. */
  function makeRoom(): boolean {
    let slowest: Going | undefined;
    for (const one of all) {
      if (!slowest || one.movedAt < slowest.movedAt) slowest = one;
    }
    if (!slowest || performance.now() - slowest.movedAt < stalled) return false;
    slowest.close();
    return true;
  }

  return {
    makeRoom,

    /** Notes an answer, or gives nothing if there are too many. */
    begin(close: () => void): Answer | undefined {
      if (all.size >= most && !makeRoom()) return undefined;
      const going: Going = {
        movedAt: performance.now(),
        close: () => {
          end();
          close();
        },
      };
      const timer = setTimeout(() => going.close(), idle);
      const end = () => {
        clearTimeout(timer);
        all.delete(going);
      };
      all.add(going);
      return {
        moved() {
          going.movedAt = performance.now();
          if (all.has(going)) timer.refresh();
        },
        end,
      };
    },
  };
}

export interface Opened {
  bytes: Buffer;
  /** Once this reader has it, or is gone. */
  close: () => void;
}

/**
 * Pictures from the database, each of them once for all who read it. `most` is
 * how many bytes they have together. What nobody reads goes first.
 */
export function createBuffers({ most }: { most: number }) {
  interface Kept {
    size: number;
    readers: number;
    bytes: Promise<Buffer>;
  }
  /** Whichever was used last is the last. */
  const kept = new Map<string, Kept>();

  const total = () =>
    [...kept.values()].reduce((sum, { size }) => sum + size, 0);

  function hasRoomFor(size: number): boolean {
    for (const [name, { readers }] of kept) {
      if (total() + size <= most) break;
      if (readers === 0) kept.delete(name);
    }
    return total() + size <= most;
  }

  return {
    /** The picture, or nothing while others have all the room. */
    async open(
      name: string,
      size: number,
      load: () => Promise<Buffer>,
    ): Promise<Opened | undefined> {
      let one = kept.get(name);
      if (!one) {
        if (!hasRoomFor(size)) return undefined;
        one = { size, readers: 0, bytes: load() };
      }
      kept.delete(name);
      kept.set(name, one);
      const mine = one;
      mine.readers++;
      try {
        const bytes = await mine.bytes;
        let isOpen = true;
        return {
          bytes,
          close() {
            if (isOpen) mine.readers--;
            isOpen = false;
          },
        };
      } catch (error) {
        mine.readers--;
        if (kept.get(name) === mine) kept.delete(name);
        throw error;
      }
    },
  };
}

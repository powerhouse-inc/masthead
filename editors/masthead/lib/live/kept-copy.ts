/**
 * The copy of a publication that stays on the device, so that the page opens
 * without a network. Only what the server has said, for one person, and never
 * anything with which somebody could sign in. See "Offline" in
 * `docs/page-api.md`.
 */
import type { PageCopy } from "../../../../lib/page-copy.js";
import type { Shelf } from "./shelf.js";

/**
 * Another one is thrown away. Goes up whenever `PageCopy` changes, which
 * `kept-copy.test.ts` looks after.
 */
export const FORMAT = 2;
/** So long a copy stays after the last visit. */
const DAYS_KEPT = 30;
const DAY = 86_400_000;

export interface Kept {
  copy: PageCopy;
  /** The server's time of the last answer in it. */
  time: number;
  /** The server's clock minus the device's. */
  offset: number;
}
/** What stands beside it, so that nobody has to read all to know its age. */
interface About {
  format: number;
  /** By the device's clock. */
  visitedAt: number;
  time: number;
  offset: number;
}

export interface Keeping {
  /** Null if there is none that can be used. Never fails. */
  load(): Promise<Kept | null>;
  /** Writes it down soon, but not too often. */
  save(kept: Kept): void;
  /** The person may not have it any more. */
  forget(): Promise<void>;
  /** Writes nothing more. */
  stop(): void;
}

const COPY = "copy ";
const ABOUT = "about ";
const personIn = (key: string) => key.split(" ").at(1);

const isAbout = (value: unknown): value is About => {
  const { format, visitedAt, time, offset } = Object(value) as Partial<About>;
  return (
    format === FORMAT &&
    [visitedAt, time, offset].every((one) => Number.isFinite(one))
  );
};
const isOld = ({ visitedAt }: About, now: number) =>
  now - visitedAt > DAYS_KEPT * DAY;

/** The first one soon, and then at most so often. */
const SOON = 1000;
const PAUSE = 5000;
/** A large copy takes long to write, and may take this part of the time. */
const SHARE = 50;
/** If only the time is another one, that is enough. */
const PAUSE_SAME = 30_000;

/** Whether both hold the same. `mark` and `here` don't matter. */
const isSame = (one: PageCopy | undefined, other: PageCopy) =>
  one?.posts === other.posts &&
  one.publication === other.publication &&
  one.around === other.around &&
  one.me === other.me &&
  one.from === other.from;

export function createKeeping(options: {
  shelf: Shelf;
  /** Whose it is, of which publication, on which Switchboard. */
  address: string;
  driveId: string;
  base: string;
  /** The device's clock. */
  now?: () => number;
}): Keeping {
  const { shelf, address, driveId, base, now = Date.now } = options;
  const name = `${address} ${driveId} ${base}`;
  const keys = [COPY + name, ABOUT + name];
  let latest: Kept | undefined;
  let written: PageCopy | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** It is only the time that waits to be written. */
  let isIdle = false;
  let isWriting = false;
  let isOver = false;
  let mayAt = 0;

  const forget = () => shelf.delete(keys).catch(() => undefined);

  async function write() {
    timer = undefined;
    if (!latest || isOver) return;
    const { copy, time, offset } = latest;
    latest = undefined;
    const isOnlyTime = isSame(written, copy);
    const about: About = { format: FORMAT, visitedAt: now(), time, offset };
    isWriting = true;
    const began = performance.now();
    try {
      await shelf.set({
        [ABOUT + name]: about,
        // Who else is there is over by the time that somebody reads it.
        ...(!isOnlyTime && { [COPY + name]: { ...copy, here: [] } }),
      });
      written = copy;
      const took = performance.now() - began;
      mayAt = performance.now() + Math.max(PAUSE, took * SHARE);
    } catch {
      // It is full, or keeps nothing. What people write needs the room more.
      stop();
      await forget();
    }
    isWriting = false;
    plan();
  }
  function plan() {
    if (!latest || isOver || isWriting || timer !== undefined) return;
    const rest = Math.max(SOON, mayAt - performance.now());
    isIdle = isSame(written, latest.copy);
    timer = setTimeout(() => void write(), isIdle ? PAUSE_SAME : rest);
  }
  function stop() {
    isOver = true;
    latest = undefined;
    clearTimeout(timer);
  }

  return {
    async load() {
      try {
        const about = await shelf.get(ABOUT + name);
        if (about === undefined) return null;
        if (isAbout(about) && !isOld(about, now())) {
          const copy = (await shelf.get(COPY + name)) as PageCopy | undefined;
          if (isOver) return null;
          if (copy?.posts instanceof Map && copy.me.id === address) {
            const { time, offset } = about;
            // Looking at it without a network is a visit, too.
            const visited: About = { ...about, visitedAt: now() };
            void shelf.set({ [ABOUT + name]: visited }).catch(() => undefined);
            return { copy, time, offset };
          }
        }
        await forget();
        return null;
      } catch {
        return null;
      }
    },
    save(kept) {
      latest = kept;
      // Something new doesn't wait for a time that was only looked at.
      if (isIdle && timer !== undefined && !isSame(written, kept.copy)) {
        clearTimeout(timer);
        timer = undefined;
      }
      plan();
    },
    forget() {
      stop();
      return forget();
    },
    stop,
  };
}

/**
 * Deletes the copies of everybody but this person, or of all if nobody is signed
 * in, and those that nobody has looked at for a month. Never fails.
 */
export async function tidyCopies(
  shelf: Shelf,
  address: string | null,
  now: number,
): Promise<void> {
  try {
    const all = await shelf.keys();
    const over = await Promise.all(
      all.map(async (key) => {
        if (personIn(key) !== address) return [key];
        if (!key.startsWith(COPY)) return [];
        const itsAbout = ABOUT + key.slice(COPY.length);
        const about = await shelf.get(itsAbout);
        const isFine = isAbout(about) && !isOld(about, now);
        return isFine ? [] : [key, itsAbout];
      }),
    );
    const keys = over.flat();
    if (keys.length > 0) await shelf.delete(keys);
  } catch {
    // Then nothing is kept here, either.
  }
}

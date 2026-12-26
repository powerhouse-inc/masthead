/**
 * Unsaved words on the device, until the server has them. Each open page keeps
 * its own, so two of them never write over each other. What a page that is gone
 * has left behind is offered to the same person, and to nobody else. Once they
 * have signed out, it stays for seven days: see `lib/sign-out.ts`.
 */
import type { Kept } from "./draft.js";

const START = "masthead:words:";
/** Where what is begun on New post stands among the small texts: no post's. */
export const TRAY = ["new", "tray"] as const;

/** Whether the page with this name is still open somewhere. */
export type IsAlive = (session: string) => Promise<boolean>;

export interface KeeperOptions {
  storage: Storage;
  publicationId: string;
  personId: string;
  session: string;
  isAlive: IsAlive;
}

export interface Older {
  key: string;
  postId: string;
  kept: Kept;
}

/** A small text beside a post, such as a note that isn't sent. */
export interface Small {
  key: string;
  postId: string;
  name: string;
  text: string;
  forget: () => void;
}

const keyOf = (...parts: string[]) =>
  START + parts.map(encodeURIComponent).join(":");

function keysIn(storage: Storage): { key: string; parts: string[] }[] {
  return Array.from({ length: storage.length }, (_, index) =>
    storage.key(index),
  ).flatMap((key) =>
    key?.startsWith(START)
      ? {
          key,
          parts: key.slice(START.length).split(":").map(decodeURIComponent),
        }
      : [],
  );
}

function read(storage: Storage, key: string): Kept | null {
  try {
    const kept = JSON.parse(storage.getItem(key) ?? "null") as Kept | null;
    return kept && typeof kept.at === "number" ? kept : null;
  } catch {
    return null;
  }
}

export type Keeper = ReturnType<typeof createKeeper>;

export function createKeeper(options: KeeperOptions) {
  const { storage, publicationId, personId, session, isAlive } = options;
  function write(key: string, text: string | null): boolean {
    try {
      if (text === null) storage.removeItem(key);
      else storage.setItem(key, text);
      return true;
    } catch {
      return false;
    }
  }
  /** For what doesn't fit back in. Then it is there as long as the page. */
  const aside = new Map<string, Older>();
  return {
    /** False if this device can't keep it. */
    keep(postId: string, kept: Kept | null): boolean {
      const key = keyOf(publicationId, personId, postId, session);
      return write(key, kept && JSON.stringify(kept));
    },
    /** One small text about a post, by its name. */
    small(postId: string, name: string) {
      const of = `${postId}/${name}`;
      const key = keyOf(publicationId, personId, of, session);
      return {
        read: () => storage.getItem(key) ?? "",
        /** False if this device can't keep it. */
        write: (text: string): boolean => write(key, text || null),
        /** What pages that are gone have left of it. */
        async left(): Promise<{ text: string; forget: () => void }[]> {
          const found = [];
          for (const { key: other, parts } of keysIn(storage)) {
            if (parts[0] !== publicationId || parts[1] !== personId) continue;
            if (parts[2] !== of || parts[3] === session) continue;
            if (await isAlive(parts[3])) continue;
            const text = storage.getItem(other);
            if (!text) continue;
            found.push({ text, forget: () => storage.removeItem(other) });
          }
          return found;
        },
      };
    },
    /** The small texts that pages which are gone have left. */
    async smalls(): Promise<Small[]> {
      const found: Small[] = [];
      for (const { key, parts } of keysIn(storage)) {
        const [publication, person, of, page] = parts;
        if (publication !== publicationId || person !== personId) continue;
        const at = of.indexOf("/");
        if (at < 0 || page === session || (await isAlive(page))) continue;
        const [postId, name] = [of.slice(0, at), of.slice(at + 1)];
        const text = storage.getItem(key);
        const forget = () => storage.removeItem(key);
        if (text) found.push({ key, postId, name, text, forget });
      }
      return found;
    },
    /** What this page has kept of the post itself. */
    own: (postId: string): Kept | null =>
      read(storage, keyOf(publicationId, personId, postId, session)),
    /**
     * What pages that are gone have left, and what this one has kept of posts
     * that aren't open any more, the latest first.
     */
    async all(): Promise<(Older & { isOwn: boolean; isKept: boolean })[]> {
      const found = [...aside.values()].map((one) => ({
        ...one,
        isOwn: false,
        isKept: false,
      }));
      for (const { key, parts } of keysIn(storage)) {
        const [publication, person, postId, page] = parts;
        if (publication !== publicationId || person !== personId) continue;
        // A small text has a name after the post's.
        if (postId.includes("/")) continue;
        const isOwn = page === session;
        if (!isOwn && (await isAlive(page))) continue;
        const kept = read(storage, key);
        if (kept) found.push({ key, postId, kept, isOwn, isKept: true });
      }
      return found.sort((one, two) => two.kept.at - one.kept.at);
    },
    /** For what the device has no room for. It is there as long as the page. */
    hold(postId: string, kept: Kept) {
      const key = keyOf(publicationId, personId, postId, session);
      aside.set(key, { key, postId, kept });
    },
    /** Throws it away. Ends in the way back. */
    forget({ key, postId, kept }: Older): () => void {
      storage.removeItem(key);
      aside.delete(key);
      return () => {
        if (!write(key, JSON.stringify(kept))) {
          aside.set(key, { key, postId, kept });
        }
      };
    },
  };
}

// Only on pages with https or on localhost.
const locks = () => navigator.locks as LockManager | undefined;
const nameOf = (session: string) => `masthead:page:${session}`;

export const isPageOpen: IsAlive = async (session) => {
  const all = await locks()?.query();
  return Boolean(all?.held?.some(({ name }) => name === nameOf(session)));
};

/**
 * A name for this page that others can ask about. The browser lets go of the
 * lock when the page is gone, also after a crash.
 */
export function openSession(): {
  session: string;
  isAlive: IsAlive;
  end: () => void;
} {
  const session = Array.from(crypto.getRandomValues(new Uint32Array(3)), (n) =>
    n.toString(36),
  ).join("");
  let end = () => {};
  const held = new Promise<void>((resolve) => (end = resolve));
  void locks()?.request(nameOf(session), () => held);
  return {
    session,
    end,
    isAlive: (other) =>
      other === session ? Promise.resolve(true) : isPageOpen(other),
  };
}

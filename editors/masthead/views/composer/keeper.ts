/**
 * Unsaved words on the device, until the server has them. Each open page keeps
 * its own, so two of them never write over each other. What a page that is gone
 * has left behind is offered to the same person.
 */
import type { Kept } from "./draft.js";

const START = "masthead:words:";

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
  kept: Kept;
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
  const aside = new Map<string, Kept>();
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
    /** What this page has kept of the post itself. */
    own: (postId: string): Kept | null =>
      read(storage, keyOf(publicationId, personId, postId, session)),
    /** What pages that are gone have left of this post, the latest first. */
    async older(postId: string): Promise<Older[]> {
      const found: Older[] = [];
      for (const { key, parts } of keysIn(storage)) {
        const [publication, person, post, other] = parts;
        if (publication !== publicationId || person !== personId) continue;
        if (post !== postId || other === session) continue;
        if (await isAlive(other)) continue;
        const kept = read(storage, key);
        if (kept) found.push({ key, kept });
      }
      for (const [key, kept] of aside) {
        if (key.startsWith(keyOf(publicationId, personId, postId))) {
          found.push({ key, kept });
        }
      }
      return found.sort((one, two) => two.kept.at - one.kept.at);
    },
    /** Throws it away. Ends in the way back. */
    forget(key: string): () => void {
      const before = storage.getItem(key);
      const kept = aside.get(key) ?? read(storage, key);
      storage.removeItem(key);
      aside.delete(key);
      return () => {
        if (!kept) return;
        try {
          storage.setItem(key, before ?? JSON.stringify(kept));
        } catch {
          aside.set(key, kept);
        }
      };
    },
  };
}

/** For people who signed out while the app wasn't open. */
export async function forgetOthers(
  storage: Storage,
  personId: string,
  isAlive: IsAlive,
) {
  for (const { key, parts } of keysIn(storage)) {
    if (parts[1] === personId) continue;
    if (!(await isAlive(parts[3]))) storage.removeItem(key);
  }
}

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
  const nameOf = (one: string) => `masthead:page:${one}`;
  // Only on pages with https or on localhost.
  const locks = navigator.locks as LockManager | undefined;
  let end = () => {};
  const held = new Promise<void>((resolve) => (end = resolve));
  void locks?.request(nameOf(session), () => held);
  return {
    session,
    end,
    async isAlive(other) {
      if (other === session) return true;
      const all = await locks?.query();
      return Boolean(all?.held?.some(({ name }) => name === nameOf(other)));
    },
  };
}

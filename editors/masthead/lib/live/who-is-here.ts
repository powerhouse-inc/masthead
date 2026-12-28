/**
 * What this tab holds for whoever is signed in: a newsroom for each publication
 * that they have opened, and the copies on the device. It stays for as long as
 * they are signed in, whatever they look at, and goes in the moment in which
 * they aren't any more, wherever they have signed out.
 */
import { tidyCopies } from "./kept-copy.js";
import type { LiveNewsroom } from "./live-newsroom.js";
import type { Shelf } from "./shelf.js";

export interface Whose {
  address: string;
  driveId: string;
  base: string;
}

export type Here = ReturnType<typeof createHere>;

export function createHere(shelf: Shelf, now: () => number = Date.now) {
  const open = new Map<string, { address: string; newsroom: LiveNewsroom }>();
  /** Undefined until somebody has said it. */
  let here: string | null | undefined;

  return {
    shelf,
    /**
     * This person is signed in, or nobody is. Ends once nothing of anybody else
     * is on the device. Every start says it, too: people can sign out where
     * Masthead isn't loaded.
     */
    async is(person: string | null): Promise<void> {
      const address = person?.toLowerCase() ?? null;
      if (address === here) return;
      here = address;
      // First of all, so that none of them writes anything more.
      for (const [key, { address: its, newsroom }] of open) {
        if (its === address) continue;
        open.delete(key);
        newsroom.close();
      }
      await tidyCopies(shelf, address, now());
    },
    /** The same one for as long as they are here, also after other drives. */
    newsroom(whose: Whose, make: () => LiveNewsroom): LiveNewsroom {
      const { address, driveId, base } = whose;
      const key = `${address} ${driveId} ${base}`;
      const known = open.get(key)?.newsroom;
      if (known) return known;
      const newsroom = make();
      open.set(key, { address, newsroom });
      return newsroom;
    },
  };
}

/** What this needs of Renown. */
export interface SignIns {
  readonly user: { address: string } | undefined;
  on: (event: "user", listener: () => void) => () => void;
}

/**
 * Tells `here` who is signed in, from now on. `find` gives Connect's Renown once
 * it is there, and `whenSet` calls when that has changed. Another tab signs
 * people out in the browser's storage, which `onStorage` tells of.
 */
export function followSignIns(
  here: Pick<Here, "is">,
  page: {
    find: () => SignIns | undefined;
    whenSet: (look: () => void) => () => void;
    onStorage: (look: () => void) => () => void;
  },
): () => void {
  let followed: SignIns | undefined;
  let leave = () => {};
  const tell = () => {
    if (followed) void here.is(followed.user?.address ?? null);
  };
  const look = () => {
    const renown = page.find();
    if (renown !== followed) {
      leave();
      followed = renown;
      leave = renown?.on("user", tell) ?? (() => {});
    }
    tell();
  };
  const stops = [page.whenSet(look), page.onStorage(tell)];
  look();
  return () => {
    leave();
    for (const stop of stops) stop();
  };
}

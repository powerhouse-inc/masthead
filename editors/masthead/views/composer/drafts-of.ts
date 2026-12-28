/**
 * The drafts of each publication that somebody works in. They belong to the tab
 * and to the person, not to the view: words that were typed right before leaving
 * Masthead for another part of Connect still go out, and whoever comes back
 * finds their drafts. They end with the sign-in, and once nothing is left to do.
 */
import { onDevice } from "../../lib/device.js";
import type { Newsroom } from "../../lib/newsroom.js";
import {
  createDrafts,
  type Drafts,
  type DraftsOptions,
  type Open,
} from "./open-drafts.js";

/** So often it looks whether drafts that nobody looks at are done. */
const LOOK = 1000;

interface Known {
  drafts: Drafts;
  /** How many views show them. */
  views: number;
  timer?: ReturnType<typeof setInterval>;
}

export function createDraftsOf(
  options: Omit<DraftsOptions, "newsroom"> = { storage: onDevice },
) {
  const all = new Map<Newsroom, Map<string, Known>>();

  function forget(newsroom: Newsroom, key: string) {
    const its = all.get(newsroom);
    clearInterval(its?.get(key)?.timer);
    its?.delete(key);
    if (its?.size === 0) all.delete(newsroom);
  }

  /** Ends them once nothing is left to do. */
  function tidy(newsroom: Newsroom, key: string, known: Known) {
    clearInterval(known.timer);
    known.timer = setInterval(() => {
      const { drafts } = known;
      if (!drafts.isOver() && !drafts.isIdle()) return;
      drafts.end();
      forget(newsroom, key);
    }, LOOK);
  }

  /** Null while nobody can work in it: drafts belong to somebody. */
  function find(newsroom: Newsroom): (Known & { key: string }) | null {
    const now = newsroom.snapshot();
    if (now.status !== "ready") return null;
    const key = `${now.publication.id} ${now.me.id}`;
    const its = all.get(newsroom) ?? new Map<string, Known>();
    all.set(newsroom, its);
    let known = its.get(key);
    if (!known || known.drafts.isOver()) {
      const drafts = createDrafts({ ...options, newsroom });
      known = { drafts, views: 0 };
      its.set(key, known);
    } else if (known.timer && known.views === 0) {
      // Whoever asks is about to show them: the next look comes after that.
      tidy(newsroom, key, known);
    }
    return Object.assign(known, { key });
  }

  return {
    of: (newsroom: Newsroom): Drafts | null => find(newsroom)?.drafts ?? null,
    /** A view shows them. Ends in what to call when it doesn't any more. */
    show(newsroom: Newsroom, drafts: Drafts): () => void {
      const its = all.get(newsroom);
      const [key, known] =
        [...(its ?? [])].find(([, one]) => one.drafts === drafts) ?? [];
      if (key === undefined || !known) return () => undefined;
      known.views++;
      clearInterval(known.timer);
      return () => {
        if (--known.views > 0) return;
        drafts.flushAll();
        tidy(newsroom, key, known);
      };
    },
    /** Before somebody signs out: all of them, wherever they were left. */
    saveAll: async (): Promise<Open[]> =>
      (
        await Promise.all(
          [...all.values()]
            .flatMap((its) => [...its.values()])
            .map(({ drafts }) => drafts.saveAll()),
        )
      ).flat(),
    /** Saves what it can. True if closing the page now would lose something. */
    flushAll: (): boolean =>
      [...all.values()]
        .flatMap((its) => [...its.values()])
        .map(({ drafts }) => drafts.flushAll())
        .some(Boolean),
  };
}

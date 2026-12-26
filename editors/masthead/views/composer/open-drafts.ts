/**
 * The drafts of everybody's posts that this person has open, or has left with
 * words that aren't saved. They outlive the screen: a save that is on its way
 * ends, and what fails is said wherever the person is by then.
 *
 * It knows no React. `drafts.tsx` hands it to the screens.
 */
import type { Newsroom, Ready } from "../../lib/newsroom.js";
import { titleOf } from "../../lib/standing.js";
import { createDraft, type Draft, type Kept } from "./draft.js";
import {
  createKeeper,
  forgetOthers,
  openSession,
  type Keeper,
} from "./keeper.js";
import { createUploads, type Uploads } from "./uploads.js";

const readyIn = (newsroom: Newsroom): Ready | null => {
  const now = newsroom.snapshot();
  return now.status === "ready" ? now : null;
};

export type Drafts = ReturnType<typeof createDrafts>;

export interface DraftsOptions {
  newsroom: Newsroom;
  storage: Storage;
  /** Called with the first post, as most people only look at the Desk. */
  openPage?: typeof openSession;
}

/** The drafts of one person. It works from the first post that is opened. */
export function createDrafts({
  newsroom,
  storage,
  openPage = openSession,
}: DraftsOptions) {
  const personId = readyIn(newsroom)?.me.id ?? "";
  const drafts = new Map<string, Draft>();
  /** Files on their way, also after the screen is closed. */
  const uploads = new Map<string, Uploads>();
  /** On how many screens each is. */
  const shown = new Map<string, number>();
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const listener of listeners) listener();
  };
  let running: { keeper: Keeper; end: () => void } | null = null;

  const ready = () => {
    const next = readyIn(newsroom);
    // After somebody else has signed in, these are no longer their drafts.
    return next?.me.id === personId ? next : null;
  };
  function start() {
    const page = openPage();
    const keeper = createKeeper({
      storage,
      publicationId: readyIn(newsroom)?.publication.id ?? "",
      personId,
      session: page.session,
      isAlive: page.isAlive,
    });
    void forgetOthers(storage, personId, page.isAlive);
    const unsubscribe = newsroom.subscribe(() => {
      for (const draft of drafts.values()) draft.look();
    });
    const end = () => {
      unsubscribe();
      page.end();
    };
    return { keeper, end };
  }
  const run = () => (running ??= start());

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    get: (postId: string): Draft | null => drafts.get(postId) ?? null,
    uploads: (postId: string): Uploads => {
      const known =
        uploads.get(postId) ??
        createUploads({
          draft: () => drafts.get(postId) ?? null,
          actions: () => ready()?.actions ?? null,
        });
      uploads.set(postId, known);
      return known;
    },
    open: (postId: string) => {
      const { keeper } = run();
      const isKnown = readyIn(newsroom)?.posts.some(({ id }) => id === postId);
      shown.set(postId, (shown.get(postId) ?? 0) + 1);
      if (!drafts.has(postId) && isKnown) {
        const keep = (kept: Kept | null) => void keeper.keep(postId, kept);
        drafts.set(postId, createDraft({ postId, ready, keep }));
        changed();
      }
      drafts.get(postId)?.look();
    },
    /** The screen is closed. Says why, if something couldn't be saved. */
    leave: async (postId: string): Promise<string | null> => {
      const draft = drafts.get(postId);
      const isOpen = () => (shown.get(postId) ?? 0) > 0;
      shown.set(postId, Math.max(0, (shown.get(postId) ?? 1) - 1));
      if (!draft || isOpen()) return null;
      await uploads.get(postId)?.idle();
      const answer = await draft.flush();
      if (isOpen() || drafts.get(postId) !== draft) return null;
      if (draft.isSaved()) {
        draft.close();
        drafts.delete(postId);
        return null;
      }
      const why = answer.ok ? "" : ` ${answer.error.message}`;
      return `Not all of your words in “${titleOf(draft.view().post)}” are saved.${why} They are kept on this device.`;
    },
    older: (postId: string) => run().keeper.older(postId),
    forget: (key: string) => run().keeper.forget(key),
    /** Saves what it can. True if something is still open. */
    flushAll: (): boolean => {
      const open = [...drafts.values()].filter((draft) => !draft.isSaved());
      for (const draft of open) void draft.flush();
      const files = [...uploads.values()].some((one) => one.view().length > 0);
      return open.length > 0 || files;
    },
    /** The app is closed. What is on its way still ends. */
    stop: () => {
      const end = running?.end;
      running = null;
      const all = [...drafts.values()];
      drafts.clear();
      void Promise.all(
        all.map((draft) => draft.flush().then(() => draft.close())),
      ).then(end);
    },
  };
}

/**
 * The drafts of everybody's posts that this person has open, or has left with
 * words that aren't saved. They outlive the screen: a save that is on its way
 * ends, and what fails is said wherever the person is by then.
 *
 * It knows no React. `drafts.tsx` hands it to the screens.
 */
import type { Answer, Newsroom, Ready } from "../../lib/newsroom.js";
import { titleOf } from "../../lib/standing.js";
import { createDraft, type Draft } from "./draft.js";
import {
  createKeeper,
  forgetOthers,
  openSession,
  type Keeper,
  type Older,
} from "./keeper.js";
import { createOutbox, joinLists, type Outbox } from "./outbox.js";
import { joinRewrites } from "./refused.js";
import { createSmallText, joinLines, type SmallText } from "./small.js";
import { createUploads, type Uploads } from "./uploads.js";

const JOINS = {
  note: joinLines,
  "note-sent": joinLists,
  change: joinLines,
  refused: joinRewrites,
};
export type SmallName = keyof typeof JOINS;

const NOBODY_HERE: Answer = {
  ok: false,
  error: { code: "SIGNED_OUT", message: "Sign in again to send this." },
};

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
  /**
   * Copies of earlier pages whose words are in the draft again. Each goes once
   * the device has them anew, or the server.
   */
  const taken = new Map<string, string[]>();
  /** All that somebody has put in, also while that waits for a save. */
  const hidden = new Set<string>();
  /** Files on their way, also after the screen is closed. */
  const uploads = new Map<string, Uploads>();
  const small = new Map<string, SmallText>();
  const outboxes = new Map<string, Outbox>();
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
  const isShown = (postId: string) => (shown.get(postId) ?? 0) > 0;

  function forgetTaken(postId: string) {
    for (const key of taken.get(postId) ?? []) run().keeper.forget(key);
    taken.delete(postId);
  }

  /** The draft of a post, or null if there is no such post here. */
  function draftOf(postId: string): Draft | null {
    const known = drafts.get(postId);
    if (known) return known;
    const { keeper } = run();
    if (!ready()?.posts.some(({ id }) => id === postId)) return null;
    // Left there by an Undo while nobody was signed in.
    const own = keeper.own(postId);
    const draft = createDraft({
      postId,
      ready,
      keep(kept) {
        const isKept = keeper.keep(postId, kept);
        if (isKept) forgetTaken(postId);
        return isKept;
      },
      again: () => {
        const open = draftOf(postId);
        if (open && !isShown(postId)) void settle(postId);
        return open;
      },
    });
    drafts.set(postId, draft);
    if (own) void draft.takeIn(own);
    changed();
    return draft;
  }

  /** Saves what nobody looks at any more, and lets go of it if that works. */
  async function settle(postId: string): Promise<string | null> {
    await uploads.get(postId)?.idle();
    const draft = drafts.get(postId);
    if (!draft || isShown(postId)) return null;
    const answer = await draft.flush();
    if (isShown(postId) || drafts.get(postId) !== draft) return null;
    if (draft.isSaved()) {
      draft.close();
      drafts.delete(postId);
      return null;
    }
    const why = answer.ok ? "" : ` ${answer.error.message}`;
    return `Not all of your words in “${titleOf(draft.view().post)}” are saved.${why} They are kept on this device.`;
  }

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
      shown.set(postId, (shown.get(postId) ?? 0) + 1);
      draftOf(postId)?.look();
    },
    /** The screen is closed. Says why, if something couldn't be saved. */
    leave: (postId: string): Promise<string | null> => {
      shown.set(postId, Math.max(0, (shown.get(postId) ?? 1) - 1));
      return settle(postId);
    },
    /** Puts words of an earlier page into the draft. */
    async takeIn(postId: string, { key, kept }: Older) {
      const draft = draftOf(postId);
      if (!draft) return;
      hidden.add(key);
      changed();
      const isKept = await draft.takeIn(kept);
      taken.set(postId, [...(taken.get(postId) ?? []), key]);
      if (isKept) forgetTaken(postId);
    },
    /** A small text beside the post, by its name. */
    small(postId: string, name: SmallName): SmallText {
      const key = `${postId}/${name}`;
      const known =
        small.get(key) ??
        createSmallText(run().keeper, postId, name, JOINS[name]);
      small.set(key, known);
      return known;
    },
    /** The notes about a post that are typed, and those on their way. */
    outbox(postId: string): Outbox {
      const known =
        outboxes.get(postId) ??
        createOutbox({
          typed: this.small(postId, "note"),
          sent: this.small(postId, "note-sent"),
          comment: (text) =>
            ready()?.actions.comment(postId, text) ??
            Promise.resolve(NOBODY_HERE),
          has: (text) =>
            ready()
              ?.posts.find(({ id }) => id === postId)
              ?.state.comments.some(
                (one) => one.author.id === personId && one.text === text,
              ) ?? false,
        });
      outboxes.set(postId, known);
      return known;
    },
    /** What earlier pages have left of a post and it doesn't have. */
    async older(postId: string): Promise<Older[]> {
      const { keeper } = run();
      const found = await keeper.older(postId);
      const draft = drafts.get(postId);
      return found.filter(({ key, kept }) => {
        if (hidden.has(key)) return false;
        if (!draft || draft.stillNew(kept).length > 0) return true;
        keeper.forget(key);
        return false;
      });
    },
    /** Throws such a copy away. Ends in the way back. */
    forget(key: string): () => void {
      const back = run().keeper.forget(key);
      changed();
      return () => {
        back();
        changed();
      };
    },
    /** Saves what it can. True if something is still open. */
    flushAll: (): boolean => {
      const open = [...drafts.values()].filter((draft) => !draft.isSaved());
      for (const draft of open) void draft.flush();
      const files = [...uploads.values()].some((one) => one.view().length > 0);
      const loose = [...small.values()].some((one) => !one.isKept());
      return open.length > 0 || files || loose;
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

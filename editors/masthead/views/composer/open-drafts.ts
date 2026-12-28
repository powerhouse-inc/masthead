/**
 * The drafts of everybody's posts that this person has open, or has left with
 * words that aren't saved. They outlive the screen, and a time in which nobody
 * is signed in: a save that is on its way ends, and what couldn't be saved goes
 * on once it can.
 *
 * It knows no React. `drafts.tsx` hands it to the screens.
 */
import { forTheTab } from "../../lib/device.js";
import { createVideos } from "../../lib/made-videos.js";
import type { AiVideo, Newsroom, PostDoc, Ready } from "../../lib/newsroom.js";
import { fieldsOf, isSaved, type Field } from "../../lib/words.js";
import { titleOf } from "../../lib/standing.js";
import { createQuestions, type Kind, type Questions } from "./ai/questions.js";
import { createBeside, type BesideWords } from "./beside.js";
import { createDraft, type Draft, type Kept } from "./draft.js";
import {
  fitsInto,
  isLocked,
  stillNewIn,
  textsOf,
  type Texts,
} from "./fields.js";
import { isPassing } from "./saver.js";
import {
  createKeeper,
  openSession,
  type Keeper,
  type Older,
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
  /** What a reload of this tab still has. */
  tab?: Storage;
  openPage?: typeof openSession;
}

/** An answer of the AI has come, or won't, or a video is over. */
export type Heard = { postId: string } & (
  | { kind: Kind; isThere: boolean }
  | { video: AiVideo }
);

/**
 * Why words can't go into their post without the person: it is approved, others
 * have changed the same text, it is out or put away, it isn't there any more, or
 * it doesn't take them.
 */
export type Held = "approved" | "changed" | "closed" | "gone" | "refused";

/** One text, as the person has it and as the post has it. */
export interface Version {
  field: Field;
  mine: string;
  /** Null if the post has no such text any more. */
  theirs: string | null;
}

/** A post with words of this person that aren't saved, and isn't open. */
export interface Unsaved {
  postId: string;
  title: string;
  /** There is no such post any more, so the words are all that is left. */
  isGone: boolean;
  /** Copies on the device. Without one, this page still tries to save them. */
  copies: readonly Older[];
  /** What was typed beside it, such as a note. Only if the post is gone. */
  beside: readonly BesideWords[];
  /** Whether the device has them. Otherwise they go with the page. */
  isKept: boolean;
  /** Null if they go out by themselves, now or once there is a connection. */
  held: Held | null;
  versions: readonly Version[];
}

/** Something that couldn't be saved before signing out. */
export interface Open {
  text: string;
  /** Otherwise it is lost once somebody signs out. */
  isKept: boolean;
}

/** So long signing out waits for a server that doesn't answer. */
const PATIENCE = 10_000;

/** The drafts of one person in one publication. */
export function createDrafts({
  newsroom,
  storage,
  tab = forTheTab,
  openPage = openSession,
}: DraftsOptions) {
  const first = readyIn(newsroom);
  if (!first) throw new Error("Drafts need somebody, and a publication.");
  const personId = first.me.id;
  const publicationId = first.publication.id;
  const drafts = new Map<string, Draft>();
  /**
   * Copies of earlier pages whose words are in the draft again. Each goes once
   * the device has them anew, or the server.
   */
  const taken = new Map<string, Older[]>();
  /** All that somebody has put in, also while that waits for a save. */
  const hidden = new Set<string>();
  /** Files on their way, also after the screen is closed. */
  const uploads = new Map<string, Uploads>();
  /** What was asked of the AI, and what it has answered. */
  const questions = new Map<string, Questions>();
  const whose = `${publicationId}:${personId}`;
  let heard = (_: Heard) => {};
  const settling = new Map<string, Promise<void>>();
  /** On how many screens each is. */
  const shown = new Map<string, number>();
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const listener of [...listeners]) listener();
  };
  let running: { keeper: Keeper; end: () => void } | null = null;
  let isOver = false;

  const ready = () => {
    const next = readyIn(newsroom);
    // Somebody else has signed in, or the page shows another publication: these
    // are no longer the drafts of what is there.
    const isOwn =
      next?.me.id === personId && next.publication.id === publicationId;
    return isOwn ? next : null;
  };
  const postOf = (postId: string) =>
    ready()?.posts.find(({ id }) => id === postId);

  function start() {
    const page = openPage();
    const { session, isAlive } = page;
    const keeper = createKeeper({
      storage,
      publicationId,
      personId,
      session,
      isAlive,
    });
    let count = ready()?.posts.length;
    let wasSure = isSure();
    if (wasSure) queueMicrotask(() => void goOn());
    const unsubscribe = newsroom.subscribe(() => {
      // Nothing can be saved any more, and the device has all there is.
      if (newsroom.isOver?.()) return end();
      for (const draft of [...drafts.values()]) draft.look();
      if (isSure() !== wasSure) {
        wasSure = !wasSure;
        if (wasSure) void goOn();
        changed();
      }
      // One is gone, or is there again.
      const now = ready()?.posts.length;
      if (now !== count) changed();
      count = now;
    });
    return {
      keeper,
      end() {
        unsubscribe();
        page.end();
      },
    };
  }
  const videos = createVideos({
    ...{ key: whose, store: storage },
    ask: () => {
      const now = ready();
      return now && ((postId) => now.actions.videosOf(postId));
    },
    onOver: (video) => heard({ postId: video.postId, video }),
  });

  /** At once. What isn't saved stays on the device, for the next page. */
  function end() {
    if (isOver) return;
    isOver = true;
    videos.end();
    for (const one of questions.values()) one.end();
    const all = [...drafts.values()];
    drafts.clear();
    for (const draft of all) draft.close();
    running?.end();
    running = null;
    changed();
  }
  const run = () => (running ??= start());
  const isShown = (postId: string) => (shown.get(postId) ?? 0) > 0;
  const beside = createBeside({
    keeper: () => run().keeper,
    ready,
    personId,
  });

  function forgetTaken(postId: string) {
    for (const one of taken.get(postId) ?? []) run().keeper.forget(one);
    taken.delete(postId);
  }

  /** Whether the server has said how things are. */
  const isSure = () => {
    const now = ready();
    return now !== null && now.online && now.asOf === undefined;
  };

  /** What the post has by now in the place of these. */
  const versionsOf = (
    fields: readonly { field: Field; text: string }[],
    post: PostDoc | undefined,
  ): Version[] => {
    const theirs = post ? (textsOf(post.state) as Partial<Texts>) : {};
    return fields.map(({ field, text }) => ({
      ...{ field, mine: text, theirs: theirs[field] ?? null },
    }));
  };
  /** Why what a draft has doesn't go out by itself. */
  function heldIn(draft: Draft): Held | null {
    const { saving, post, leftovers } = draft.view();
    if (saving.is === "held") return "approved";
    if (saving.is === "clash") return "changed";
    if (leftovers.length > 0)
      return isLocked(post.state) ? "closed" : "changed";
    return saving.is === "unsaved" && !isPassing(saving.why) ? "refused" : null;
  }
  /** The same for what an earlier page has left. `goOn` takes the others. */
  function heldFrom(kept: Kept, post: PostDoc, isAlone: boolean): Held | null {
    if (!isSure()) return null;
    if (isLocked(post.state)) return "closed";
    if (isAlone && fitsInto(kept, textsOf(post.state))) return null;
    return "changed";
  }

  /** The draft of a post, or null if there is no such post here. */
  function draftOf(postId: string): Draft | null {
    const known = drafts.get(postId);
    if (known) return known;
    if (isOver || !postOf(postId)) return null;
    const { keeper } = run();
    // Left there by an Undo while nobody was signed in.
    const own = keeper.own(postId);
    const draft: Draft = createDraft({
      postId,
      ready,
      keep(kept) {
        // One that is closed must not put its texts in the place of those that
        // are typed in the open one.
        const open = drafts.get(postId);
        if (open && open !== draft) return open.view().isKept;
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
    // Saved at last, with nobody looking.
    draft.subscribe(() => {
      if (!isShown(postId) && draft.isSaved()) void settle(postId);
    });
    if (own) void draft.takeIn(own);
    changed();
    return draft;
  }

  /**
   * What a page before this one has left goes into its post by itself, as if it
   * had just been typed, and is saved from there. Only if the post is as it was
   * when it was written: otherwise the person looks at both, and chooses.
   */
  async function goOn(only?: string) {
    if (isOver) return;
    const all = await run().keeper.all();
    for (const { isOwn, isKept: _, ...one } of all) {
      const { key, postId, kept } = one;
      if (isOwn || hidden.has(key) || (only !== undefined && postId !== only)) {
        continue;
      }
      const post = postOf(postId);
      const isAlone = !all.some(
        (other) => other.key !== key && other.postId === postId,
      );
      const isFree = drafts.get(postId)?.isSaved() ?? true;
      if (!post || !isAlone || !isFree) continue;
      const texts = textsOf(post.state);
      if (!fitsInto(kept, texts) || stillNewIn(kept, texts).length === 0) {
        continue;
      }
      await takeIn(postId, one);
      if (!isShown(postId)) void settle(postId);
    }
  }
  async function takeIn(postId: string, one: Older) {
    const draft = draftOf(postId);
    if (!draft) return;
    hidden.add(one.key);
    changed();
    const isKept = await draft.takeIn(one.kept);
    taken.set(postId, [...(taken.get(postId) ?? []), one]);
    if (isKept) forgetTaken(postId);
  }

  /** Saves what nobody looks at any more, and lets go of it if that works. */
  function settle(postId: string): Promise<void> {
    const known = settling.get(postId);
    if (known) return known;
    const next = settleNow(postId).finally(() => settling.delete(postId));
    settling.set(postId, next);
    return next;
  }
  async function settleNow(postId: string) {
    await uploads.get(postId)?.idle();
    const draft = drafts.get(postId);
    if (!draft || isShown(postId)) return;
    await draft.flush();
    if (isShown(postId) || drafts.get(postId) !== draft) return;
    const isGone = ready() !== null && !postOf(postId);
    if (draft.isSaved() || isGone) {
      draft.close();
      drafts.delete(postId);
      const kept = draft.kept();
      if (kept && !draft.view().isKept) run().keeper.hold(postId, kept);
    }
    changed();
  }

  /** What isn't saved and isn't open, the latest first. */
  async function unsaved(): Promise<Unsaved[]> {
    // Whoever hasn't written anything here has no page yet.
    const now = ready();
    if (!now || isOver) return [];
    const byPost = new Map<string, Unsaved>();
    for (const [postId, draft] of drafts) {
      if (isShown(postId) || draft.isSaved()) continue;
      const { post, isKept, words, leftovers } = draft.view();
      const about = { postId, title: titleOf(post), isGone: false, isKept };
      const saved = textsOf(post.state);
      const open = fieldsOf(words)
        .map((field) => ({ field, text: words[field] ?? "" }))
        .filter(({ field, text }) => !isSaved(field, text, saved[field]));
      byPost.set(postId, {
        ...{ ...about, copies: [], beside: [], held: heldIn(draft) },
        versions: versionsOf([...open, ...leftovers], post),
      });
    }
    const all = await run().keeper.all();
    for (const { isOwn, isKept, ...one } of all) {
      const { key, postId, kept } = one;
      const post = postOf(postId);
      if (hidden.has(key) || (isOwn && drafts.has(postId))) continue;
      if (post && stillNewIn(kept, textsOf(post.state)).length === 0) continue;
      const title = post ? titleOf(post) : kept.title || "Untitled post";
      const known = byPost.get(postId);
      const isAlone = all.filter((some) => some.postId === postId).length < 2;
      const words = fieldsOf(kept.mine).map((field) => ({
        ...{ field, text: kept.mine[field] ?? "" },
      }));
      const fields = post && stillNewIn(kept, textsOf(post.state));
      const open = [...words, ...kept.leftovers].filter(
        ({ field }) => !fields || fields.includes(field),
      );
      byPost.set(postId, {
        ...{ postId, title, isGone: !post },
        copies: [...(known?.copies ?? []), one],
        beside: [],
        isKept: isKept && (known?.isKept ?? true),
        held: post
          ? (known?.held ?? heldFrom(kept, post, isAlone && !known))
          : "gone",
        versions: [...(known?.versions ?? []), ...versionsOf(open, post)],
      });
    }
    // Beside a post that is there, they are found where they were typed.
    for (const one of await beside.all()) {
      const { postId } = one;
      if (postOf(postId)) continue;
      const known = byPost.get(postId);
      byPost.set(postId, {
        ...{ postId, title: known?.title ?? "Untitled post", isGone: true },
        copies: known?.copies ?? [],
        beside: [
          ...(known?.beside ?? []),
          {
            ...one,
            forget() {
              one.forget();
              changed();
            },
          },
        ],
        isKept: known?.isKept ?? beside.unsent().get(postId)?.isKept ?? true,
        held: "gone",
        versions: known?.versions ?? [],
      });
    }
    return [...byPost.values()];
  }

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    get: (postId: string): Draft | null => drafts.get(postId) ?? null,
    small: beside.small,
    outbox: (postId: string) => beside.outbox(postId),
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
    questions: (postId: string): Questions => {
      const known: Questions =
        questions.get(postId) ??
        createQuestions({
          ...{ postId, key: whose, store: tab },
          actions: () => ready()?.actions ?? null,
          onAnswer(kind, isThere) {
            const begun = kind === "video" ? known.view().video?.value : null;
            if (!begun) return heard({ postId, kind, isThere });
            // From here on it goes by itself.
            videos.follow(begun);
            known.discard("video");
          },
        });
      questions.set(postId, known);
      return known;
    },
    videos,
    /** Tells one listener of each answer of the AI, on whatever screen. */
    hear: (listener: (one: Heard) => void) => {
      heard = listener;
      return () => {
        if (heard === listener) heard = () => {};
      };
    },
    open: (postId: string) => {
      shown.set(postId, (shown.get(postId) ?? 0) + 1);
      draftOf(postId)?.look();
      changed();
      void goOn(postId);
    },
    /** The screen is closed. */
    leave: (postId: string): Promise<void> => {
      shown.set(postId, Math.max(0, (shown.get(postId) ?? 1) - 1));
      return settle(postId);
    },
    unsaved,
    /** Puts words of an earlier page into the draft. */
    takeIn,
    /** What earlier pages have left of a post and it doesn't have. */
    async older(postId: string): Promise<Older[]> {
      if (isOver) return [];
      const { keeper } = run();
      const found = await keeper.all();
      const draft = drafts.get(postId);
      return found.filter((one) => {
        if (one.postId !== postId || one.isOwn || hidden.has(one.key)) {
          return false;
        }
        if (!draft || draft.stillNew(one.kept).length > 0) return true;
        keeper.forget(one);
        return false;
      });
    },
    /** Throws such a copy away. Ends in the way back. */
    forget(one: Older): () => void {
      const back = run().keeper.forget(one);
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
      return open.length > 0 || files || beside.isLoose();
    },
    /**
     * Saves everything, before somebody signs out. Ends in the titles of the
     * posts for which that didn't work, and why.
     */
    async saveAll(): Promise<Open[]> {
      const waiting: Promise<unknown>[] = [
        ...[...drafts.values()].map((draft) => draft.flush()),
        ...[...uploads.values()].map((one) => one.idle()),
      ];
      const patience = new Promise((resolve) => setTimeout(resolve, PATIENCE));
      await Promise.race([Promise.all(waiting), patience]);
      const says = (postId: string, what: string) => {
        const post = postOf(postId);
        return `“${post ? titleOf(post) : "Untitled post"}”: ${what}`;
      };
      const texts = [...drafts].flatMap(([postId, draft]) => {
        if (draft.isSaved()) return [];
        const { saving, isKept } = draft.view();
        const why = {
          held: "The post is approved, and your change isn’t saved yet.",
          clash: "There are two versions of a text, and nobody has chosen yet.",
          unsaved: "why" in saving ? saving.why.message : "",
          saved: "Some of your words have no place in it any more.",
          waiting: "The server doesn’t answer.",
          saving: "The server doesn’t answer.",
        }[saving.is];
        const lost = isKept
          ? ""
          : " This device can’t keep your words, so copy them.";
        return { text: says(postId, why + lost), isKept };
      });
      const files = [...uploads]
        .filter(([, one]) => one.view().length > 0)
        .map(([postId]) => ({
          text: says(postId, "A file isn’t in it yet, and can’t be kept."),
          isKept: false,
        }));
      const notes = [...beside.unsent()].map(([postId, { isKept }]) => {
        const lost = isKept ? "" : " This device can’t keep it, so copy it.";
        const what = `What you wrote beside it isn’t sent.${lost}`;
        return { text: says(postId, what), isKept };
      });
      return [...texts, ...files, ...notes];
    },
    end,
    isOver: () => isOver,
    /** Whether nothing is left that could still go out, or would be lost. */
    isIdle: () =>
      drafts.size === 0 &&
      [...uploads.values()].every((one) => one.view().length === 0) &&
      [...questions.values()].every((one) => !one.isAsking()) &&
      !beside.isSending() &&
      !beside.isLoose(),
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

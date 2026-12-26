/**
 * The drafts of everybody's posts that this person has open, or has left with
 * words that aren't saved. They outlive the screen: a save that is on its way
 * ends, and what fails is said wherever the person is by then.
 */
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { Newsroom, Ready } from "../../lib/newsroom.js";
import { titleOf } from "../../lib/standing.js";
import { useToaster } from "../../ui/Toasts.js";
import type { Field } from "../../lib/words.js";
import {
  createDraft,
  type Draft,
  type DraftView,
  type Kept,
  type Shift,
} from "./draft.js";
import {
  createKeeper,
  forgetOthers,
  openSession,
  type Keeper,
  type Older,
} from "./keeper.js";
import { createUploads, type Upload, type Uploads } from "./uploads.js";

const readyIn = (newsroom: Newsroom): Ready | null => {
  const now = newsroom.snapshot();
  return now.status === "ready" ? now : null;
};

type Drafts = ReturnType<typeof createDrafts>;

/** The drafts of one person. It works from the first post that is opened. */
function createDrafts(newsroom: Newsroom) {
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
    const page = openSession();
    const keeper = createKeeper({
      storage: localStorage,
      publicationId: readyIn(newsroom)?.publication.id ?? "",
      personId,
      session: page.session,
      isAlive: page.isAlive,
    });
    void forgetOthers(localStorage, personId, page.isAlive);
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

const DraftsContext = createContext<Drafts | null>(null);

/** Give it a `key` of the person: nobody gets the drafts of another. */
export function DraftsProvider({
  newsroom,
  children,
}: {
  newsroom: Newsroom;
  children: ReactNode;
}) {
  const drafts = useMemo(() => createDrafts(newsroom), [newsroom]);
  useEffect(() => {
    const onHide = () => {
      if (document.hidden) drafts.flushAll();
    };
    /** The words are on the device, but only there. */
    const onUnload = (event: BeforeUnloadEvent) => {
      if (drafts.flushAll()) event.preventDefault();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("beforeunload", onUnload);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("beforeunload", onUnload);
      drafts.stop();
    };
  }, [drafts]);
  return <DraftsContext value={drafts}>{children}</DraftsContext>;
}

function useDrafts(): Drafts {
  const drafts = useContext(DraftsContext);
  if (!drafts) throw new Error("A draft needs a <DraftsProvider>.");
  return drafts;
}

/** The draft of the post on the screen. Null for a moment, until it is open. */
export function useDraft(postId: string): Draft | null {
  const drafts = useDrafts();
  const { say } = useToaster();
  useEffect(() => {
    drafts.open(postId);
    return () => {
      void drafts.leave(postId).then((trouble) => {
        if (trouble) say({ text: trouble, isRefusal: true });
      });
    };
  }, [drafts, postId, say]);
  return useSyncExternalStore(drafts.subscribe, () => drafts.get(postId));
}

export const useDraftView = (draft: Draft): DraftView =>
  useSyncExternalStore(draft.subscribe, draft.view);

/** The files that somebody is adding to the post. */
export function useUploads(postId: string): [readonly Upload[], Uploads] {
  const uploads = useDrafts().uploads(postId);
  return [useSyncExternalStore(uploads.subscribe, uploads.view), uploads];
}

/**
 * One text, for the field it is typed in. Only that field is drawn with every
 * key, and all around it follows a moment later.
 */
export function useField(draft: Draft, field: Field): [string, Shift | null] {
  const read =
    <T,>(of: (view: DraftView) => T) =>
    () =>
      of(draft.view());
  const value = useSyncExternalStore(
    draft.subscribe,
    read(({ words }) => words[field] ?? ""),
  );
  const shift = useSyncExternalStore(
    draft.subscribe,
    read(({ shifts }) => shifts.get(field) ?? null),
  );
  return [value, shift];
}

/** What an earlier page has left on this device and the post doesn't have. */
export function useOlder(draft: Draft): {
  older: readonly Older[];
  takeIn: (one: Older) => void;
  /** Ends in the way back. */
  forget: (one: Older) => () => void;
} {
  const drafts = useDrafts();
  const [older, setOlder] = useState<readonly Older[]>([]);
  useEffect(() => {
    let isOpen = true;
    void drafts.older(draft.postId).then((found) => {
      if (!isOpen) return;
      const fresh = found.filter((one) => {
        if (draft.stillNew(one.kept).length > 0) return true;
        drafts.forget(one.key);
        return false;
      });
      setOlder(fresh);
    });
    return () => {
      isOpen = false;
    };
  }, [drafts, draft]);
  return useMemo(() => {
    const forget = (one: Older) => {
      const back = drafts.forget(one.key);
      setOlder((all) => all.filter(({ key }) => key !== one.key));
      return () => {
        back();
        setOlder((all) => [...all, one]);
      };
    };
    return {
      older,
      forget,
      takeIn: (one) => void draft.takeIn(one.kept).then(() => void forget(one)),
    };
  }, [drafts, draft, older]);
}

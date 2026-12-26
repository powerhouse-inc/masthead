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
  type Shift,
} from "./draft.js";
import {
  createKeeper,
  forgetOthers,
  openSession,
  type Keeper,
  type Older,
} from "./keeper.js";

interface Drafts {
  open(postId: string): Draft;
  /** The screen is closed. Says why, if something couldn't be saved. */
  leave(postId: string): Promise<string | null>;
  older(postId: string): Promise<Older[]>;
  forget: Keeper["forget"];
  /** Saves what it can. True if something is still open. */
  flushAll(): boolean;
  dispose(): void;
}

const readyIn = (newsroom: Newsroom): Ready | null => {
  const now = newsroom.snapshot();
  return now.status === "ready" ? now : null;
};

function createDrafts(newsroom: Newsroom): Drafts {
  const now = readyIn(newsroom);
  const page = openSession();
  const personId = now?.me.id ?? "";
  const keeper = createKeeper({
    storage: localStorage,
    publicationId: now?.publication.id ?? "",
    personId,
    session: page.session,
    isAlive: page.isAlive,
  });
  void forgetOthers(localStorage, personId, page.isAlive);
  const drafts = new Map<string, Draft>();
  const shown = new Map<string, number>();
  const ready = () => {
    const next = readyIn(newsroom);
    // After somebody else has signed in, these are no longer their drafts.
    return next?.me.id === personId ? next : null;
  };
  const unsubscribe = newsroom.subscribe(() => {
    for (const draft of drafts.values()) draft.look();
  });
  return {
    open(postId) {
      const draft =
        drafts.get(postId) ??
        createDraft({
          postId,
          ready,
          keep: (kept) => void keeper.keep(postId, kept),
        });
      drafts.set(postId, draft);
      shown.set(postId, (shown.get(postId) ?? 0) + 1);
      draft.look();
      return draft;
    },
    async leave(postId) {
      const draft = drafts.get(postId);
      const left = (shown.get(postId) ?? 1) - 1;
      shown.set(postId, left);
      if (!draft || left > 0) return null;
      const answer = await draft.flush();
      if ((shown.get(postId) ?? 0) > 0) return null;
      if (draft.isSaved()) {
        draft.close();
        drafts.delete(postId);
        return null;
      }
      const why = answer.ok ? "" : ` ${answer.error.message}`;
      return `Not all of your words in “${titleOf(draft.view().post)}” are saved.${why} They are kept on this device.`;
    },
    older: (postId) => keeper.older(postId),
    forget: keeper.forget,
    flushAll() {
      const open = [...drafts.values()].filter((draft) => !draft.isSaved());
      for (const draft of open) void draft.flush();
      return open.length > 0;
    },
    dispose() {
      unsubscribe();
      for (const draft of drafts.values()) draft.close();
      drafts.clear();
      page.end();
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
  const [drafts, setDrafts] = useState<Drafts | null>(null);
  useEffect(() => {
    const next = createDrafts(newsroom);
    setDrafts(next);
    const onHide = () => {
      if (document.hidden) next.flushAll();
    };
    /** The words are on the device, but only there. */
    const onUnload = (event: BeforeUnloadEvent) => {
      if (next.flushAll()) event.preventDefault();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("beforeunload", onUnload);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("beforeunload", onUnload);
      next.dispose();
    };
  }, [newsroom]);
  return drafts && <DraftsContext value={drafts}>{children}</DraftsContext>;
}

/** The draft of the post on the screen. Null for a moment, until it is open. */
export function useDraft(postId: string): Draft | null {
  const drafts = useContext(DraftsContext);
  if (!drafts) throw new Error("useDraft needs a <DraftsProvider>.");
  const { say } = useToaster();
  const [draft, setDraft] = useState<Draft | null>(null);
  useEffect(() => {
    setDraft(drafts.open(postId));
    return () => {
      void drafts.leave(postId).then((trouble) => {
        if (trouble) say({ text: trouble, isRefusal: true });
      });
    };
  }, [drafts, postId, say]);
  return draft?.postId === postId ? draft : null;
}

const NOTHING = () => () => {};

export const useDraftView = <D extends Draft | null>(
  draft: D,
): D extends Draft ? DraftView : DraftView | null =>
  useSyncExternalStore(
    draft?.subscribe ?? NOTHING,
    () => draft?.view() ?? null,
  ) as D extends Draft ? DraftView : DraftView | null;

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
  const drafts = useContext(DraftsContext);
  const [older, setOlder] = useState<readonly Older[]>([]);
  useEffect(() => {
    let isOpen = true;
    void drafts?.older(draft.postId).then((found) => {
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
      const back = drafts?.forget(one.key);
      setOlder((all) => all.filter(({ key }) => key !== one.key));
      return () => {
        back?.();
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

/** The drafts of `open-drafts.ts`, for the screens. */
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { Newsroom } from "../../lib/newsroom.js";
import { onDevice } from "../../lib/device.js";
import type { Field } from "../../lib/words.js";
import type { Draft, DraftView } from "./draft.js";
import type { Older } from "./keeper.js";
import { createDrafts, type Drafts, type Unsaved } from "./open-drafts.js";
import type { Outbox } from "./outbox.js";
import type { Upload, Uploads } from "./uploads.js";

const DraftsContext = createContext<Drafts | null>(null);

/**
 * Give it a `key` of the publication and the person: nobody gets the drafts of
 * another. It stays where it is while nobody is signed in, and goes on once the
 * same person is back.
 */
export function DraftsProvider({
  newsroom,
  children,
}: {
  newsroom: Newsroom;
  children: ReactNode;
}) {
  const drafts = useMemo(
    () => createDrafts({ newsroom, storage: onDevice }),
    [newsroom],
  );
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

export function useDrafts(): Drafts {
  const drafts = useContext(DraftsContext);
  if (!drafts) throw new Error("A draft needs a <DraftsProvider>.");
  return drafts;
}

/** The draft of the post on the screen. Null for a moment, until it is open. */
export function useDraft(postId: string): Draft | null {
  const drafts = useDrafts();
  useEffect(() => {
    drafts.open(postId);
    // What couldn't be saved is said by `LeftWords`, on every other screen.
    return () => void drafts.leave(postId);
  }, [drafts, postId]);
  return useSyncExternalStore(drafts.subscribe, () => drafts.get(postId));
}

export const useDraftView = (draft: Draft): DraftView =>
  useSyncExternalStore(draft.subscribe, draft.view);

/** The files that somebody is adding to the post. */
export function useUploads(postId: string): [readonly Upload[], Uploads] {
  const uploads = useDrafts().uploads(postId);
  return [useSyncExternalStore(uploads.subscribe, uploads.view), uploads];
}

/** The notes about a post that are on their way. */
export function useOutbox(postId: string): [readonly string[], Outbox] {
  const outbox = useDrafts().outbox(postId);
  return [useSyncExternalStore(outbox.subscribe, outbox.view), outbox];
}

/**
 * One text, for the field it is typed in. Only that field is drawn with every
 * key, and all around it follows a moment later.
 */
export const useField = (draft: Draft, field: Field): string =>
  useSyncExternalStore(draft.subscribe, () => draft.view().words[field] ?? "");

/** Posts with words that aren't saved, and that aren't open. */
export function useUnsaved(): readonly Unsaved[] {
  const drafts = useDrafts();
  const [found, setFound] = useState<readonly Unsaved[]>([]);
  useEffect(() => {
    let isOpen = true;
    const look = () =>
      void drafts.unsaved().then((next) => {
        if (isOpen) setFound(next);
      });
    look();
    const stop = drafts.subscribe(look);
    return () => {
      isOpen = false;
      stop();
    };
  }, [drafts]);
  return found;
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
    const look = () =>
      void drafts.older(draft.postId).then((found) => {
        if (isOpen) setOlder(found);
      });
    look();
    const stop = drafts.subscribe(look);
    return () => {
      isOpen = false;
      stop();
    };
  }, [drafts, draft]);
  return useMemo(
    () => ({
      older,
      forget: (one) => drafts.forget(one),
      takeIn: (one) => void drafts.takeIn(draft.postId, one),
    }),
    [drafts, draft, older],
  );
}

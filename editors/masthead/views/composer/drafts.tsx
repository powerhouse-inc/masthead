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
import { useToaster } from "../../ui/Toasts.js";
import type { Field } from "../../lib/words.js";
import type { Draft, DraftView, Shift } from "./draft.js";
import type { Older } from "./keeper.js";
import { createDrafts, type Drafts } from "./open-drafts.js";
import type { Upload, Uploads } from "./uploads.js";

const DraftsContext = createContext<Drafts | null>(null);

/** Give it a `key` of the person: nobody gets the drafts of another. */
export function DraftsProvider({
  newsroom,
  children,
}: {
  newsroom: Newsroom;
  children: ReactNode;
}) {
  const drafts = useMemo(
    () => createDrafts({ newsroom, storage: localStorage }),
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

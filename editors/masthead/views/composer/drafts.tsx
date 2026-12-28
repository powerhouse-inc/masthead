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
import { isOpenIn, type Videos } from "../../lib/made-videos.js";
import { newestOf } from "../../lib/newest.js";
import { useReady } from "../../lib/use-newsroom.js";
import type { AiVideo, Newsroom, Ready } from "../../lib/newsroom.js";
import type { Field } from "../../lib/words.js";
import type { Draft, DraftView } from "./draft.js";
import type { Asked, Form, Questions } from "./ai/questions.js";
import type { Older } from "./keeper.js";
import { createDraftsOf } from "./drafts-of.js";
import type { Drafts, Unsaved } from "./open-drafts.js";
import type { Outbox } from "./outbox.js";
import type { Upload, Uploads } from "./uploads.js";

const DraftsContext = createContext<Drafts | null>(null);

/** One for the tab. The page can be closed while no view is there, too. */
const draftsOf = createDraftsOf();
if (typeof window !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) draftsOf.flushAll();
  });
  // The words are on the device, but only there.
  window.addEventListener("beforeunload", (event) => {
    if (draftsOf.flushAll()) event.preventDefault();
  });
}

/** Saves all that this person has written in this tab. */
export const saveAllDrafts = () => draftsOf.saveAll();

/**
 * Gives the drafts of whoever works in this newsroom, once it is `ready`. While
 * it isn't, there are none: they belong to a person and a publication, and
 * nobody gets those of another.
 */
export function DraftsProvider({
  newsroom,
  ready,
  children,
}: {
  newsroom: Newsroom;
  ready: Ready | null;
  children: ReactNode;
}) {
  const whose = ready && `${ready.publication.id} ${ready.me.id}`;
  const drafts = useMemo(
    () => (whose === null ? null : draftsOf.of(newsroom)),
    [newsroom, whose],
  );
  useEffect(
    () => (drafts ? draftsOf.show(newsroom, drafts) : undefined),
    [newsroom, drafts],
  );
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

/** What somebody has asked the AI about the post, and what came. */
export function useQuestions(postId: string): [Asked, Questions] {
  const questions = useDrafts().questions(postId);
  return [useSyncExternalStore(questions.subscribe, questions.view), questions];
}
/** What is filled in for the next question. */
export const useAiForm = (questions: Questions): Form =>
  useSyncExternalStore(questions.subscribe, questions.form);

/** The videos that the AI makes for this person, for all posts. */
export function useVideos(): [readonly AiVideo[], Videos] {
  const { videos } = useDrafts();
  const { posts } = useReady();
  const all = useSyncExternalStore(videos.subscribe, videos.view);
  const open = useMemo(() => all.filter(isOpenIn(posts)), [all, posts]);
  return [open, videos];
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
    const looks = newestOf(() => drafts.unsaved(), setFound);
    looks.ask();
    const stop = drafts.subscribe(looks.ask);
    return () => {
      looks.stop();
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
    const looks = newestOf(() => drafts.older(draft.postId), setOlder);
    looks.ask();
    const stop = drafts.subscribe(looks.ask);
    return () => {
      looks.stop();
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

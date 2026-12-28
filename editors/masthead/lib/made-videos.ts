/**
 * The videos that the AI makes for this person. They go on by themselves for
 * some minutes, so somebody has to look for them wherever the person is by
 * then: on another screen, or on a page that was loaded anew. This asks
 * Masthead's own API, and only while there is a video to ask about.
 */
import { keepIn, readKept } from "./device.js";
import type { AiVideo, Answering, PostDoc } from "./newsroom.js";

/** So often it looks: the server doesn't know anything sooner. */
export const EVERY = 15_000;
/** Where the device keeps which posts have one, and which were seen to. */
export const VIDEOS_KEPT_IN = "masthead:videos:";
/** After that, the server has forgotten a video as well. */
const DAY = 24 * 3_600_000;
const KEPT = 30 * DAY;

interface Known {
  postId: string;
  at: number;
  /** Somebody has used it, or thrown it away. */
  isSeenTo: boolean;
}
type AllKnown = Partial<Record<string, Known>>;
const isKnown = (value: unknown): value is AllKnown =>
  typeof value === "object" &&
  value !== null &&
  Object.values(value).every(
    (one: unknown) =>
      typeof one === "object" && one !== null && "postId" in one && "at" in one,
  );

/** Neither in its post already, from another device, nor of one that is gone. */
export const isOpenIn =
  (posts: readonly PostDoc[]) =>
  ({ postId, file }: AiVideo): boolean => {
    const media = posts.find(({ id }) => id === postId)?.state.media;
    return media !== undefined && !media.some(({ ref }) => ref === file?.ref);
  };

export interface VideosOptions {
  /** Whose they are: the publication and the person. */
  key: string;
  store: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  /** `videosOf` of the newsroom. Null while nobody is signed in. */
  ask: () => ((postId: string) => Answering<readonly AiVideo[]>) | null;
  /** One is ready, or has failed. */
  onOver?: (video: AiVideo) => void;
}

export type Videos = ReturnType<typeof createVideos>;

export function createVideos({ key, store, ask, onOver }: VideosOptions) {
  const kept = `${VIDEOS_KEPT_IN}${key}`;
  const all = new Map<string, AiVideo>();
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const end = new AbortController();
  let shown: readonly AiVideo[] = [];
  /** Whether the last look at the videos of a post has got an answer. */
  const looks = new Map<string, boolean>();

  const known = (): AllKnown => {
    const found = Object.entries(readKept(store, kept, isKnown) ?? {});
    return Object.fromEntries(
      found.filter(([, one]) => one && Date.now() - one.at < KEPT),
    );
  };
  const isSeenTo = (id: string) => known()[id]?.isSeenTo === true;
  function note(id: string, postId: string, isDone: boolean) {
    const next = { postId, at: Date.now(), isSeenTo: isDone };
    keepIn(store, kept, { ...known(), [id]: next });
  }
  function changed() {
    shown = [...all.values()]
      .filter(({ id }) => !isSeenTo(id))
      .toSorted((one, other) => other.createdAt.localeCompare(one.createdAt));
    for (const listener of [...listeners]) listener();
  }

  function take(video: AiVideo) {
    const before = all.get(video.id);
    all.set(video.id, video);
    if (isSeenTo(video.id)) return;
    if (!known()[video.id]) note(video.id, video.postId, false);
    const wasRunning = before?.state === "RUNNING";
    if (wasRunning && video.state !== "RUNNING") onOver?.(video);
  }
  async function look(postId: string) {
    const answer = await ask()?.(postId);
    if (end.signal.aborted) return;
    looks.set(postId, answer?.ok === true);
    if (answer?.ok) {
      for (const video of answer.value) take(video);
      if (answer.value.length > 0) changed();
    }
    plan();
  }

  /** The posts with a video that isn't over, or where that isn't known. */
  const openPosts = () => {
    const open = Object.entries(known()).flatMap(([id, one]) => {
      const state = all.get(id)?.state ?? "RUNNING";
      return one && !one.isSeenTo && state === "RUNNING" ? [one.postId] : [];
    });
    const missed = [...looks].flatMap(([id, isOk]) => (isOk ? [] : [id]));
    return [...new Set([...open, ...missed])];
  };
  function plan() {
    clearTimeout(timer);
    if (end.signal.aborted || openPosts().length === 0) return;
    timer = setTimeout(() => void lookAtAll(), EVERY);
  }
  async function lookAtAll() {
    for (const postId of openPosts()) await look(postId);
    plan();
  }
  if (openPosts().length > 0) void lookAtAll();

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** All that nobody has seen to yet, the newest first. */
    view: () => shown,
    of: (postId: string) => shown.filter((one) => one.postId === postId),
    /** Those that wait for the person. */
    over: () => shown.filter(({ state }) => state !== "RUNNING"),
    /** One has just begun. */
    follow(video: AiVideo) {
      take(video);
      changed();
      plan();
    },
    /** For a post that is open: one may come from another device. */
    look,
    /** Whether the page knows if a video of the post is still being made. */
    isKnown: (postId: string) => looks.get(postId) === true,
    /** Used, or thrown away. Ends in the way back. */
    dismiss(id: string): () => void {
      const postId = all.get(id)?.postId ?? known()[id]?.postId;
      if (postId === undefined) return () => undefined;
      note(id, postId, true);
      changed();
      return () => {
        note(id, postId, false);
        changed();
      };
    },
    end() {
      end.abort();
      clearTimeout(timer);
      listeners.clear();
    },
  };
}

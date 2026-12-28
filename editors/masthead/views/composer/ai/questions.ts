/**
 * What one person has asked the AI about one post, and what came. It belongs to
 * the tab, like the drafts: whoever looks at another screen meanwhile finds the
 * answer when they are back. Nothing here changes the post.
 */
import { GIVEN_UP, mayRepeat, newRequest } from "../../../lib/asking.js";
import { keepIn } from "../../../lib/device.js";
import type {
  Actions,
  AiAnswers,
  AiCheck,
  AiDraft,
  AiImages,
  AiPrompt,
  AiRewrite,
  AiTeasers,
  AiVideo,
  Answering,
  Asking,
  ImagesOrder,
  PostText,
  Refusal,
  RewriteWish,
  TeasersWish,
  VideoOrder,
} from "../../../lib/newsroom.js";
import type { Field, Words } from "../../../lib/words.js";

interface Wishes {
  draft: { brief: string };
  /** `from` is where the marked words begin. */
  rewrite: RewriteWish & { field: Field; from: number };
  teasers: TeasersWish;
  check: PostText & { field: Field };
  prompt: PostText;
  images: ImagesOrder;
  /** Over once it has begun. */
  video: VideoOrder;
}
interface Values {
  draft: AiDraft;
  rewrite: AiRewrite;
  teasers: AiTeasers;
  check: AiCheck;
  prompt: AiPrompt;
  images: AiImages;
  video: AiVideo;
}
export type Kind = keyof Wishes;

export interface Question<K extends Kind> {
  /** Null if it was asked before the page was loaded. */
  wish: Wishes[K] | null;
  /** The texts on the screen when it was asked, or null as above. */
  seen: Words | null;
  state: "asking" | "there" | "failed" | "stopped";
  value: Values[K] | null;
  why: Refusal | null;
  /** The parts of the answer that somebody has taken or thrown away. */
  done: ReadonlySet<string>;
  /** Asked before the page was loaded, and nobody has said yet what became of it. */
  isLooking?: boolean;
}
export type Asked = { readonly [K in Kind]?: Question<K> | undefined };

const ASK: {
  [K in Kind]: (
    to: Actions,
    wish: Wishes[K],
    asking: Asking,
  ) => Answering<Values[K]>;
} = {
  draft: (to, { brief }, asking) => to.writeDraft(brief, asking),
  rewrite: (to, { text, selection, instruction }, asking) =>
    to.rewrite({ text, selection, instruction }, asking),
  teasers: (to, wish, asking) => to.writeTeasers(wish, asking),
  check: (to, { title, excerpt, text }, asking) =>
    to.checkText({ title, excerpt, text }, asking),
  prompt: (to, post, asking) => to.writeImagePrompt(post, asking),
  images: (to, order, asking) => to.makeImages(order, asking),
  video: (to, order, asking) => to.makeVideo(order, asking),
};

/** What each answer is kept for: all of it is paid for. */
const KEPT: readonly (keyof AiAnswers & Kind)[] = [
  ...(["draft", "rewrite", "teasers", "check"] as const),
  ...(["prompt", "images", "video"] as const),
];
/** Those that people order at a price. */
const PRICED: readonly Kind[] = ["images", "video"];
/** Where the tab keeps the requests: random characters, and nothing else. */
export const KEPT_IN = "masthead:asked:";
/** So often a page that comes back looks for an answer. */
const LOOK = 5000;
/** After one failure after the other, it takes longer, up to this. */
const SLOWEST = 60_000;
/** An order can still be on its way to the server when the first look is there. */
const GONE = 2;

type Requests = Partial<Record<Kind, string>>;

/** What somebody has filled in for the next question. */
export interface Form {
  /** For another version of a text. */
  instruction: string;
  /** Places that get no teaser this time. */
  leftOut: readonly string[];
  imagePrompt: string;
  count: number;
  /** Null for the one that the open place needs, or the model's own. */
  imageShape: string | null;
  imageSize: string | null;
  /** The image of the post to start from, by its `ref`. */
  imageFrom: string | null;
  videoPrompt: string;
  /** Null for the shortest. */
  seconds: number | null;
  videoShape: string | null;
  videoSize: string | null;
  hasSound: boolean;
  videoFrom: string | null;
}
const EMPTY: Form = {
  ...{ instruction: "", leftOut: [], imagePrompt: "", count: 2 },
  ...{ imageShape: null, imageSize: null, imageFrom: null },
  ...{ videoPrompt: "", seconds: null, videoShape: null, videoSize: null },
  ...{ hasSound: true, videoFrom: null },
};

export interface QuestionsOptions {
  postId: string;
  /** Whose they are: the publication and the person. */
  key: string;
  store: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  /** Null while nobody is signed in. */
  actions: () => Actions | null;
  /** An answer has come, or won't. */
  onAnswer?: (kind: Kind, isThere: boolean) => void;
}

export type Questions = ReturnType<typeof createQuestions>;

export function createQuestions({
  postId,
  key,
  store,
  actions,
  onAnswer,
}: QuestionsOptions) {
  let asked: Asked = {};
  let form = EMPTY;
  /** Of each open question. */
  const open = new Map<Kind, { request: string; stop: AbortController }>();
  /** The last request of each kind, until it is known what became of it. */
  const unsure = new Map<Kind, string>();
  const isSure = (kind: Kind, request: string) => {
    if (unsure.get(kind) === request) unsure.delete(kind);
  };
  const listeners = new Set<() => void>();
  const kept = `${KEPT_IN}${key}`;

  function set<K extends Kind>(kind: K, next: Question<K> | undefined) {
    const { [kind]: _, ...others } = asked;
    asked = next ? { ...others, [kind]: next } : others;
    for (const listener of [...listeners]) listener();
  }
  const change = <K extends Kind>(kind: K, more: Partial<Question<K>>) => {
    const now: Question<K> | undefined = asked[kind];
    if (now) set(kind, { ...now, ...more });
  };

  function allRequests(): Record<string, Requests> {
    try {
      const found = JSON.parse(store.getItem(kept) ?? "{}") as unknown;
      return (found ?? {}) as Record<string, Requests>;
    } catch {
      return {};
    }
  }
  function remember(kind: Kind, request: string | undefined) {
    const { [postId]: own, ...others } = allRequests();
    const next = { ...own, [kind]: request };
    const isEmpty = Object.values(next).filter(Boolean).length === 0;
    const all = isEmpty ? others : { ...others, [postId]: next };
    if (Object.keys(all).length === 0) store.removeItem(kept);
    else keepIn(store, kept, all);
  }

  async function send<K extends Kind>(
    kind: K,
    wish: Wishes[K],
    seen: Words | null,
    request: string,
  ) {
    const to = actions();
    if (!to) return;
    const own = { request, stop: new AbortController() };
    open.set(kind, own);
    unsure.set(kind, request);
    remember(kind, request);
    const next = {
      wish,
      seen,
      value: null,
      why: null,
      done: new Set<string>(),
    };
    set(kind, { ...next, state: "asking" });
    const { signal } = own.stop;
    const answer = await ASK[kind](to, wish, { request, signal });
    if (answer.ok || !mayRepeat(answer.error.code)) isSure(kind, request);
    // Discarded, or something else was asked since.
    if (open.get(kind) !== own) return;
    if (answer.ok) change(kind, { state: "there", value: answer.value });
    else {
      const isStopped = answer.error.code === "CANCELLED";
      const state = isStopped ? "stopped" : "failed";
      change(kind, { state, why: answer.error });
      if (isStopped) return;
    }
    onAnswer?.(kind, answer.ok);
  }

  /** What an earlier page has asked. It looks until it knows, or is stopped. */
  async function comeBack(kind: keyof AiAnswers & Kind, request: string) {
    const own = { request, stop: new AbortController() };
    const isOver = () => open.get(kind) !== own || own.stop.signal.aborted;
    open.set(kind, own);
    unsure.set(kind, request);
    const nothing = { wish: null, seen: null, value: null, why: null };
    const its = { ...nothing, done: new Set<string>() };
    set(kind, { ...its, state: "asking", isLooking: true });
    own.stop.signal.addEventListener("abort", () => {
      if (open.get(kind) !== own) return;
      change(kind, { state: "stopped", why: GIVEN_UP });
    });
    let failures = 0;
    let gone = 0;
    const wait = () =>
      new Promise((go) =>
        setTimeout(
          go,
          Math.min(LOOK * 2 ** Math.max(0, failures - 1), SLOWEST),
        ),
      );
    for (; ; await wait()) {
      if (isOver()) return;
      const answer = await actions()?.keptAnswer(request);
      if (isOver()) return;
      if (!answer?.ok) {
        failures++;
        continue;
      }
      failures = 0;
      const { value } = answer;
      if (value.is === "running") {
        change(kind, { isLooking: false });
        continue;
      }
      const found = value.is === "there" ? value.answers[kind] : undefined;
      if (found) {
        isSure(kind, request);
        change(kind, { state: "there", value: found, isLooking: false });
        return onAnswer?.(kind, true);
      }
      if (value.is !== "failed" && ++gone < GONE) continue;
      isSure(kind, request);
      remember(kind, undefined);
      if (value.is !== "failed") return set(kind, undefined);
      change(kind, { state: "failed", why: value.why, isLooking: false });
      return onAnswer?.(kind, false);
    }
  }
  const before = allRequests()[postId] ?? {};
  for (const kind of KEPT) {
    const request = before[kind];
    if (request !== undefined) void comeBack(kind, request);
  }

  return {
    view: () => asked,
    form: () => form,
    fill(more: Partial<Form>) {
      form = { ...form, ...more };
      for (const listener of [...listeners]) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** `seen` is what the texts are on the screen. */
    ask<K extends Kind>(kind: K, wish: Wishes[K], seen: Words) {
      if (asked[kind]?.state === "asking") return;
      void send(kind, wish, seen, newRequest());
    },
    /** The same question. It is paid twice only if the first try got a no. */
    again<K extends Kind>(kind: K) {
      const now: Question<K> | undefined = asked[kind];
      if (!now || now.state === "asking") return;
      const last = open.get(kind)?.request;
      const isSame = now.why !== null && mayRepeat(now.why.code);
      if (!now.wish) {
        if (isSame && last !== undefined) void comeBack(kind, last);
        return;
      }
      const request = (isSame ? last : undefined) ?? newRequest();
      void send(kind, now.wish, now.seen, request);
    },
    stop: (kind: Kind) => open.get(kind)?.stop.abort(),
    /** Throws it away, and stops it. Ends in the way back. */
    discard<K extends Kind>(kind: K): () => void {
      const was = asked[kind];
      const own = open.get(kind);
      open.delete(kind);
      own?.stop.abort();
      // What may still come at a price is found again by the next page.
      if (!PRICED.includes(kind) || !unsure.has(kind)) {
        remember(kind, undefined);
      }
      set(kind, undefined);
      return () => {
        if (asked[kind] || was?.state !== "there") return;
        if (own) {
          open.set(kind, own);
          remember(kind, own.request);
        }
        set(kind, was);
      };
    },
    /** Somebody has taken this part, or doesn't want it. Ends in the way back. */
    settle(kind: Kind, ...parts: readonly string[]): () => void {
      const done = asked[kind]?.done ?? new Set<string>();
      const added = parts.filter((part) => !done.has(part));
      change(kind, { done: new Set([...done, ...added]) });
      return () => {
        const now = asked[kind]?.done ?? new Set<string>();
        const left = [...now].filter((part) => !added.includes(part));
        change(kind, { done: new Set(left) });
      };
    },
    /**
     * Whether an earlier order may still be made and paid for. Nobody should
     * order anew without knowing that.
     */
    mayStillRun: (kind: Kind) => unsure.has(kind),
    /** Whether something is on its way that this page has asked for. */
    isAsking: () =>
      Object.values(asked).some(
        ({ state, wish }) => state === "asking" && wish !== null,
      ),
    /** Nobody is here for the answers any more. */
    end() {
      for (const { stop } of open.values()) stop.abort();
      open.clear();
      listeners.clear();
    },
  };
}

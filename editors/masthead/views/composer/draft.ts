/**
 * What one person is writing into one post: the words on the screen, what the
 * server has of them, and everything in between. It saves by itself, joins what
 * others have written meanwhile, and gives no word away: whatever isn't saved
 * is kept on the device and is in sight.
 *
 * It knows no React. `drafts.tsx` keeps one for each post that is open.
 */
import { fingerprint } from "../../../../document-models/post/fingerprint.js";
import type {
  Answer,
  Answering,
  PostDoc,
  PostState,
  Ready,
  Refusal,
  Revised,
} from "../../lib/newsroom.js";
import { revisionAfter } from "../../lib/revision.js";
import {
  fieldsOf,
  idIn,
  isAlt,
  isPlace,
  isSaved,
  tagsIn,
  wordsOf,
  type Field,
  type Words,
} from "../../lib/words.js";
import {
  merge,
  settle,
  type Choice,
  type Joins,
  type Merged,
} from "./merge.js";
import { newsBetween, withNews, type News } from "./news.js";

/** Words that have no place in the post any more. */
export interface Leftover {
  field: Field;
  text: string;
  /**
   * The place or file is `gone`, the post is `locked` because it goes out, or
   * the words are of an `older` session and touch what was typed since.
   */
  why: "gone" | "locked" | "older";
}

/** What the device keeps until the server has it. */
export interface Kept {
  at: number;
  /** For finding it again. */
  title: string;
  /** The unsaved texts, and what each of them was made from. */
  mine: Words;
  base: Words;
  /** On their way. Whether they arrived isn't known. */
  sent: Words;
  leftovers: readonly Leftover[];
}

export type Saving =
  | { is: "saved" | "waiting" | "saving" }
  /** The post is approved, and a change would take that back. */
  | { is: "held" }
  /** Somebody else has changed the same words. */
  | { is: "clash" }
  | { is: "unsaved"; why: Refusal };

export interface Shift {
  from: string;
  /** Where a place in that text is now. */
  moved: (offset: number) => number;
}

export interface DraftView {
  /** The post as the server has it. What is typed since is in `words`. */
  post: PostDoc;
  words: Words;
  saving: Saving;
  /** By field, both versions of what nobody but a person can decide. */
  clashes: ReadonlyMap<Field, Merged>;
  refused: ReadonlyMap<Field, Refusal>;
  /** What others have changed, until one has read it. */
  news: readonly News[];
  leftovers: readonly Leftover[];
  /** For the cursor, where a text changed without being typed in. */
  shifts: ReadonlyMap<Field, Shift>;
}

export interface DraftOptions {
  postId: string;
  /** What there is at this moment, or null once one is signed out. */
  ready: () => Ready | null;
  /** Keeps it on the device, or deletes it. */
  keep: (kept: Kept | null) => void;
}

/** After this long without a key it saves, and at the latest after `MOST`. */
const PAUSE = 800;
const MOST = 6000;
/** How long to wait before trying again after a failure. */
const AGAIN = [4000, 10_000, 30_000, 60_000];
/** So many conflicts in a row, and it takes a break. */
const TRIES = 8;

const LINES = new Set<Field>(["title", "slug"]);
const joinsOf = (field: Field): Joins =>
  LINES.has(field) || isAlt(field) ? "line" : isPlace(field) ? "short" : "long";

const mergeTags = (base: string, mine: string, theirs: string): string => {
  const [was, my, their] = [base, mine, theirs].map(tagsIn);
  const kept = their.filter((tag) => my.includes(tag) || !was.includes(tag));
  const added = my.filter((tag) => !was.includes(tag) && !kept.includes(tag));
  return [...kept, ...added].join(", ");
};

function mergeField(field: Field, base = "", mine = "", theirs = ""): Merged {
  if (field !== "tags") return merge(base, mine, theirs, joinsOf(field));
  const text = isSaved(field, base, theirs)
    ? mine
    : isSaved(field, base, mine)
      ? theirs
      : mergeTags(base, mine, theirs);
  const moved = (offset: number) => Math.min(offset, text.length);
  return { text, base: theirs, theirs, joins: "line", clashes: [], moved };
}

/** Once it goes out, and in the archive, a post stays as it is. */
export const isLocked = ({ status }: PostState): boolean =>
  status === "PUBLISHING" || status === "PUBLISHED" || status === "ARCHIVED";

const refusal = (message: string): { ok: false; error: Refusal } => ({
  ok: false,
  error: { code: "REFUSED", message },
});
const DONE = { ok: true, value: undefined } as const;

/** It may work in a moment, without anybody changing the text. */
const isPassing = ({ code }: Refusal) =>
  code === "OFFLINE" || code === "FAILED" || code === "SIGNED_OUT";

type Actions = Ready["actions"];
interface Send {
  key: string;
  fields: Field[];
  run: (actions: Actions, revision: number) => Answering<number | void>;
}

const textsOf = (state: PostState) => wordsOf(state) as Record<string, string>;

export type Draft = ReturnType<typeof createDraft>;

export function createDraft({ postId, ready, keep }: DraftOptions) {
  const find = () => ready()?.posts.find(({ id }) => id === postId);
  const first = find();
  if (!first) throw new Error(`There is no post ${postId}.`);

  let post = first;
  /** What the server has, as far as this draft has heard. */
  const server = textsOf(post.state);
  /** What the words were made from. The same, but for clashes. */
  const base = { ...server };
  const words = { ...server };
  /** On their way, or without an answer. */
  const sent = new Map<Field, string>();
  let revision = post.state.contentRevision;
  const clashes = new Map<Field, Merged>();
  const refused = new Map<Field, { text: string; why: Refusal }>();
  let news: News[] = [];
  /** How often something came in that this draft didn't send. */
  let foreign = 0;
  let leftovers: Leftover[] = [];
  let shifts = new Map<Field, Shift>();
  /** A passing trouble that holds up everything. */
  let trouble: Refusal | null = null;
  let failures = 0;
  /** The approval that one has agreed to take back. */
  let consentedTo: string | null = null;
  let isRunning = false;
  let isComposing = false;
  let isClosed = false;
  let current: DraftView | null = null;
  const listeners = new Set<() => void>();

  // ── what isn't saved ────────────────────────────────────────────────────

  const at = (all: Record<string, string>, field: Field) =>
    (all as Partial<typeof all>)[field] ?? "";
  const unsaved = (): Field[] =>
    fieldsOf(words).filter(
      (field) =>
        clashes.has(field) ||
        !isSaved(field, at(words, field), at(base, field)),
    );
  const refusalOf = (field: Field) => {
    const last = refused.get(field);
    return last?.text === at(words, field) ? last.why : undefined;
  };
  const isHeld = () =>
    post.state.status === "APPROVED" && post.state.approvedAt !== consentedTo;
  /** What could go to the server now. */
  const sendable = (): Field[] =>
    unsaved().filter(
      (field) =>
        !clashes.has(field) &&
        !refusalOf(field) &&
        (field === "brief" || !isHeld()),
    );

  function saving(): Saving {
    const open = unsaved();
    if (open.length === 0) return { is: "saved" };
    if (trouble) return { is: "unsaved", why: trouble };
    if (sendable().length > 0) return { is: isRunning ? "saving" : "waiting" };
    if (clashes.size > 0) return { is: "clash" };
    const why = open.map(refusalOf).find((one) => one !== undefined);
    return why ? { is: "unsaved", why } : { is: "held" };
  }

  function view(): DraftView {
    current ??= {
      post,
      words: { ...words },
      saving: saving(),
      clashes: new Map(clashes),
      refused: new Map(
        [...refused.keys()].flatMap((field) => {
          const why = refusalOf(field);
          return why ? [[field, why]] : [];
        }),
      ),
      news,
      leftovers,
      shifts,
    };
    return current;
  }
  function changed() {
    current = null;
    for (const listener of [...listeners]) listener();
  }

  function keepNow() {
    // Once somebody has signed out, nothing of theirs is written any more.
    if (isClosed || !ready()) return;
    const open = unsaved();
    if (open.length === 0 && leftovers.length === 0) return keep(null);
    const only = (all: Record<string, string>): Words =>
      Object.fromEntries(open.map((field) => [field, at(all, field)]));
    keep({
      at: Date.now() + (ready()?.offset ?? 0),
      title: at(words, "title") || post.state.title,
      mine: only(words),
      base: only(base),
      sent: Object.fromEntries(sent),
      leftovers,
    });
  }

  // ── what others write ───────────────────────────────────────────────────

  /** Compares one text with the server's, and takes over what fits. */
  function join(field: Field, theirs: string) {
    const mine = at(words, field);
    const merged = mergeField(field, at(base, field), mine, theirs);
    if (merged.text !== mine) {
      shifts = new Map(shifts).set(field, { from: mine, moved: merged.moved });
    }
    words[field] = merged.text;
    base[field] = merged.base;
    server[field] = theirs;
    if (merged.clashes.length > 0) clashes.set(field, merged);
    else clashes.delete(field);
  }

  const leave = (field: Field, why: Leftover["why"], text: string) => {
    leftovers = [
      ...leftovers.filter((one) => one.field !== field || one.text !== text),
      { field, text, why },
    ];
  };

  /** Takes over the post as it is now. `quietly`: all of it is one's own. */
  function absorb(next: PostDoc, quietly = false) {
    if (next.revision < post.revision) return;
    const theirs = textsOf(next.state);
    const me = ready()?.me.id ?? "";
    for (const [field, text] of sent) {
      if (theirs[field] !== text) continue;
      // It arrived, although nobody said so.
      base[field] = server[field] = text;
      sent.delete(field);
    }
    if (next !== post && !quietly) {
      if (fingerprint(next.state) !== fingerprint(post.state)) foreign++;
      news = withNews(news, newsBetween(post, next, server, theirs, me));
    }
    const locked = isLocked(next.state);
    const mine = new Set(unsaved());
    for (const field of fieldsOf(words)) {
      const isGone = !(field in theirs);
      if (!isGone && !(locked && field !== "brief")) continue;
      const text = at(words, field);
      const arrived = isSaved(field, text, at(theirs, field));
      if (mine.has(field) && !arrived && text.trim() !== "") {
        leave(field, isGone ? "gone" : "locked", text);
      }
      clashes.delete(field);
      refused.delete(field);
      sent.delete(field);
      if (isGone) {
        delete words[field];
        delete base[field];
        delete server[field];
      } else base[field] = words[field] = server[field] = theirs[field];
    }
    for (const field of fieldsOf(theirs)) {
      if (!(field in words)) {
        words[field] = base[field] = server[field] = theirs[field];
      } else join(field, theirs[field]);
    }
    post = next;
    revision = next.state.contentRevision;
  }

  /** Looks if the post has changed. While something is sent, it waits. */
  function look() {
    if (isClosed || isRunning || isComposing) return;
    const next = find();
    if (!next) return;
    const isBack = trouble?.code === "OFFLINE" && ready()?.online;
    if (next === post && !isBack) return;
    if (next !== post) {
      absorb(next);
      keepNow();
      // Nothing is left that could still fail.
      if (unsaved().length === 0) trouble = null;
    }
    if (isBack) retry();
    else if (sendable().length > 0 && !trouble) plan();
    changed();
  }

  // ── saving ──────────────────────────────────────────────────────────────

  function nextSend(done: ReadonlySet<string>): Send | undefined {
    const open = sendable();
    const sends: Send[] = [];
    const add = (key: string, fields: Field[], run: Send["run"]) =>
      sends.push({ key, fields, run });
    const together = open.filter((field) =>
      ["title", "excerpt", "body", "tags"].includes(field),
    );
    if (together.length > 0) {
      const { tags, ...texts } = Object.fromEntries(
        together.map((field) => [field, at(words, field)]),
      ) as { tags?: string };
      const change = {
        ...texts,
        ...(tags === undefined ? {} : { tags: tagsIn(tags) }),
      };
      add("text", together, (actions, on) =>
        actions.editPost(postId, change, on),
      );
    }
    for (const field of open) {
      const text = at(words, field);
      if (field === "slug") {
        const slug = text.trim() || null;
        add(field, [field], (actions, on) =>
          actions.editPost(postId, { slug }, on),
        );
      } else if (field === "brief") {
        const was = at(server, field);
        add(field, [field], (actions) => actions.editBrief(postId, text, was));
      } else if (isPlace(field)) {
        const change = { text: text.trim() === "" ? null : text };
        add(field, [field], (actions, on) =>
          actions.editDestination(postId, idIn(field), change, on),
        );
      } else if (isAlt(field)) {
        add(field, [field], (actions, on) =>
          actions.describeMedia(postId, idIn(field), text, on),
        );
      }
    }
    return sends.find(({ key }) => !done.has(key));
  }

  let queue: Promise<unknown> = Promise.resolve();
  /** One person's changes go one after another. */
  function enqueue<T>(job: () => Promise<T>): Promise<T> {
    const running = queue.then(async () => {
      isRunning = true;
      changed();
      try {
        return await job();
      } finally {
        isRunning = false;
        look();
        keepNow();
        if (!isClosed && !trouble && sendable().length > 0) plan();
        changed();
      }
    });
    queue = running.catch(() => undefined);
    return running;
  }

  /** Takes over what came while something was sent. */
  function catchUp() {
    const next = find();
    if (next && next !== post) absorb(next);
  }

  async function sendOne(send: Send): Promise<"done" | "again" | "stop"> {
    const now = ready();
    if (!now || isClosed) return "stop";
    const texts = send.fields.map(
      (field) => [field, at(words, field)] as const,
    );
    for (const [field, text] of texts) sent.set(field, text);
    keepNow();
    changed();
    const answer = await send.run(now.actions, revision);
    if (answer.ok) {
      trouble = null;
      failures = 0;
      if (typeof answer.value === "number") revision = answer.value;
      for (const [field, text] of texts) {
        base[field] = server[field] = text;
        sent.delete(field);
        refused.delete(field);
      }
      const next = find();
      if (next) absorb(next, next.state.contentRevision === revision);
      return "done";
    }
    const { error } = answer;
    // Only a failure leaves open whether it arrived.
    if (error.code !== "FAILED") {
      for (const field of send.fields) sent.delete(field);
    }
    if ("newer" in error) {
      absorb(error.newer);
      catchUp();
      return "again";
    }
    if (isPassing(error)) {
      trouble = error;
      failures++;
      return "stop";
    }
    for (const [field, text] of texts) refused.set(field, { text, why: error });
    return "done";
  }

  /** Sends each text once, or until nothing is left that could be sent. */
  async function saveAll(isThorough: boolean) {
    clearTimers();
    const done = new Set<string>();
    catchUp();
    for (let tries = 0; tries < TRIES;) {
      const send = nextSend(isThorough ? new Set() : done);
      if (!send) return;
      const ended = await sendOne(send);
      if (ended === "stop") break;
      if (ended === "again") tries++;
      else done.add(send.key);
    }
    // After a failure it tries again by itself. Offline it waits for the net.
    if (trouble?.code === "FAILED" && !isClosed) {
      const wait = AGAIN[Math.min(failures, AGAIN.length) - 1];
      againTimer = setTimeout(retry, wait);
    }
  }

  let pauseTimer: ReturnType<typeof setTimeout> | undefined;
  let mostTimer: ReturnType<typeof setTimeout> | undefined;
  let againTimer: ReturnType<typeof setTimeout> | undefined;
  function clearTimers() {
    clearTimeout(pauseTimer);
    clearTimeout(mostTimer);
    clearTimeout(againTimer);
    mostTimer = undefined;
  }
  const save = () => {
    // Half a syllable of Japanese isn't worth saving, and mustn't change.
    if (isComposing) return plan();
    void enqueue(() => saveAll(false));
  };
  function plan() {
    if (isClosed || trouble || isRunning) return;
    clearTimeout(pauseTimer);
    pauseTimer = setTimeout(save, PAUSE);
    mostTimer ??= setTimeout(save, MOST);
  }

  function retry() {
    trouble = null;
    clearTimers();
    changed();
    if (unsaved().length > 0) void enqueue(() => saveAll(false));
  }

  /** Why something isn't saved, or that all is. */
  function savedOrWhy(): Answer {
    const state = saving();
    switch (state.is) {
      case "saved":
        return DONE;
      case "unsaved":
        return { ok: false, error: state.why };
      case "clash":
        return refusal("Choose between the two versions of the text first.");
      case "held":
        return refusal("Save your change to the approved text first.");
      default:
        return refusal("The text isn’t saved yet. Try again in a moment.");
    }
  }

  // ── what a screen does with it ──────────────────────────────────────────

  function write(field: Field, text: string) {
    if (at(words, field) === text) return;
    words[field] = text;
    if (clashes.has(field)) join(field, at(server, field));
    keepNow();
    if (sendable().length > 0) plan();
    changed();
  }

  return {
    postId,
    view,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    look,
    write,
    retry,
    isSaved: () => unsaved().length === 0 && leftovers.length === 0,

    /** While letters are put together, nothing may change the text. */
    compose(isOn: boolean) {
      isComposing = isOn;
      if (!isOn) look();
    },

    /** Saves at once, and says if anything is left. */
    flush: (): Promise<Answer> =>
      saving().is === "saved" && !isRunning
        ? Promise.resolve(DONE)
        : enqueue(async () => {
            await saveAll(true);
            return savedOrWhy();
          }),

    /**
     * Any other change of the post, after the text is saved and before anything
     * else is. After a conflict it is made again, on the newer post, unless it
     * takes away a text that is no longer the one on the screen.
     */
    change<T>(
      task: (revision: number, post: PostDoc) => Answering<T>,
      { takesAway }: { takesAway?: Field } = {},
    ): Answering<T> {
      const seen = takesAway && at(words, takesAway);
      return enqueue(async () => {
        await saveAll(true);
        for (let tries = 1; ; tries++) {
          if (takesAway && !isSaved(takesAway, seen, at(server, takesAway))) {
            return refusal(
              "Somebody has just changed this text. Read it, then try again.",
            );
          }
          const answer = await task(revision, post);
          const next = find();
          if (answer.ok) {
            const { value } = answer;
            const now = revisionOf(value, revision, next ?? post);
            if (next) absorb(next, next.state.contentRevision === now);
            return answer;
          }
          if (!("newer" in answer.error) || tries >= TRIES) return answer;
          absorb(answer.error.newer);
          catchUp();
        }
      });
    },

    /**
     * A step such as submitting. Pressed twice, or while somebody else was
     * faster, the second one would undo what has come in between.
     */
    step<T>(task: () => Answering<T>): Answering<T> {
      const { status, approvedAt } = post.state;
      return enqueue(async () => {
        await saveAll(true);
        const saved = savedOrWhy();
        if (!saved.ok) return saved;
        if (
          post.state.status !== status ||
          post.state.approvedAt !== approvedAt
        ) {
          return refusal("Somebody was faster. Look where the post is now.");
        }
        const answer = await task();
        catchUp();
        return answer;
      });
    },

    /** An upload takes its time, and saving goes on meanwhile. */
    async upload<T extends { mediaId: string }>(
      task: () => Answering<T>,
    ): Answering<T> {
      const answer = await task();
      await enqueue(() => {
        catchUp();
        if (answer.ok) {
          const { mediaId } = answer.value;
          news = news.filter(
            (one) => one.what !== "file" || one.mediaId !== mediaId,
          );
        }
        return Promise.resolve();
      });
      return answer;
    },

    /**
     * A verdict, or anything else that is about exactly the text on the screen
     * when it was pressed. If somebody else has changed anything since, it
     * isn't given, and the person has to look first. `task` gets that post and
     * must not ask for a newer one, however often it has to be signed.
     */
    judge<T>(task: (read: PostDoc) => Answering<T>): Answering<T> {
      const seen = foreign;
      return enqueue(async () => {
        await saveAll(true);
        const saved = savedOrWhy();
        if (!saved.ok) return saved;
        if (news.length > 0 || foreign !== seen) {
          return refusal("The post has changed. Read what is new first.");
        }
        const answer = await task(post);
        catchUp();
        return answer;
      });
    },

    /** One has seen what the others have changed. */
    read: () => {
      if (news.length === 0) return;
      news = [];
      changed();
    },

    /** Decides a clash. Ends in the way back. */
    settle(field: Field, clash: number, choice: Choice): () => void {
      const merged = clashes.get(field);
      const [text, from] = [at(words, field), at(base, field)];
      const restore = () => {
        [words[field], base[field]] = [text, from];
        join(field, at(server, field));
        keepNow();
        changed();
      };
      if (!merged) return restore;
      const next = settle(merged, clash, choice);
      if (next.text !== merged.text) {
        shifts = new Map(shifts).set(field, {
          from: merged.text,
          moved: next.moved,
        });
      }
      [words[field], base[field]] = [next.text, next.base];
      join(field, at(server, field));
      keepNow();
      if (sendable().length > 0) plan();
      changed();
      return restore;
    },

    /** Agrees that the change takes the approval back. */
    consent: () => {
      consentedTo = post.state.approvedAt ?? null;
      changed();
      void enqueue(() => saveAll(false));
    },

    /** Takes one's unsaved words out of the text. Ends in the way back. */
    revert(): () => void {
      const mine = unsaved().map((field) => [field, at(words, field)] as const);
      for (const [field] of mine) {
        words[field] = base[field] = at(server, field);
        clashes.delete(field);
      }
      keepNow();
      changed();
      return () => mine.forEach(([field, text]) => write(field, text));
    },

    /** The texts in it that the post doesn't have. */
    stillNew: (kept: Kept): Field[] => [
      ...fieldsOf(kept.mine).filter((field) => {
        const theirs = at(server, field);
        const mine = kept.mine[field];
        return (
          !isSaved(field, mine, theirs) &&
          (kept.sent[field] === undefined ||
            !isSaved(field, kept.sent[field], theirs) ||
            !isSaved(field, mine, kept.sent[field]))
        );
      }),
      ...kept.leftovers.map(({ field }) => field),
    ],

    /** Puts words of an earlier session back in, or beside the text. */
    async takeIn(kept: Kept) {
      await enqueue(() => saveAll(true));
      const own = new Set(unsaved());
      const locked = isLocked(post.state);
      for (const field of fieldsOf(kept.mine)) {
        const text = kept.mine[field] ?? "";
        const from = kept.base[field] ?? "";
        const theirs = at(server, field);
        if (!(field in words)) leave(field, "gone", text);
        else if (locked && field !== "brief") leave(field, "locked", text);
        else if (own.has(field)) {
          // Something was typed since, and isn't saved either.
          const both = mergeField(field, from, text, at(words, field));
          if (both.clashes.length > 0) leave(field, "older", text);
          else words[field] = both.text;
        } else {
          words[field] = text;
          base[field] = kept.sent[field] === theirs ? theirs : from;
          join(field, theirs);
        }
      }
      for (const { field, text, why } of kept.leftovers)
        leave(field, why, text);
      keepNow();
      if (sendable().length > 0) plan();
      changed();
    },

    /** Throws leftover words away. Ends in the way back. */
    drop(field: Field, text?: string): () => void {
      const before = leftovers;
      leftovers = leftovers.filter(
        (one) =>
          one.field !== field || (text !== undefined && one.text !== text),
      );
      keepNow();
      changed();
      return () => {
        for (const one of before) {
          if (!leftovers.includes(one)) leave(one.field, one.why, one.text);
        }
        keepNow();
        changed();
      };
    },

    /** Stops. What isn't saved stays on the device. */
    close() {
      keepNow();
      isClosed = true;
      clearTimers();
      listeners.clear();
    },
  };
}

/** The revision that a change ended in, if all before it is known. */
function revisionOf(value: unknown, mine: number, newest: PostDoc): number {
  if (typeof value === "number") return value;
  const isRevised = typeof value === "object" && value && "madeOn" in value;
  if (!isRevised) return mine;
  const next = revisionAfter(mine, value as Revised, newest);
  return next.ok ? next.value : mine;
}

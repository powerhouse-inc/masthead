/**
 * Saves the texts of one post by itself: after a pause in the typing, one
 * change after another, again after a failure, and joined with what others have
 * written meanwhile.
 */
import type {
  Answer,
  Answering,
  PostDoc,
  Ready,
  Refusal,
  SeenWithPlaces,
} from "../../lib/newsroom.js";
import { seenIn } from "../../lib/revision.js";
import type { Field } from "../../lib/words.js";
import { approvalOf, type Saving } from "./draft-types.js";
import { textsOf } from "./fields.js";
import { sendsFor, type Send } from "./sends.js";
import type { PostTexts } from "./texts.js";

/** After this long without a key it saves, and at the latest after `MOST`. */
const PAUSE = 800;
const MOST = 6000;
/** So long it waits for a word that is being composed. */
const MOST_COMPOSED = 3000;
/** How long to wait before trying again after a failure. */
const AGAIN = [4000, 10_000, 30_000, 60_000];
/** So many conflicts in a row, and it takes a break. */
export const TRIES = 8;

export const refusal = (message: string): { ok: false; error: Refusal } => ({
  ok: false,
  error: { code: "REFUSED", message },
});
export const DONE = { ok: true, value: undefined } as const;

const WENT_BACK: Refusal = {
  code: "FAILED",
  message:
    "The server answers with an older version of this post than the one you see here.",
};
const TOO_BUSY: Refusal = {
  code: "FAILED",
  message: "The post changes all the time, so your text doesn’t get through.",
};

/** It may work in a moment, without anybody changing the text. */
export const isPassing = ({ code }: Refusal) =>
  code === "OFFLINE" ||
  code === "FAILED" ||
  code === "SIGNED_OUT" ||
  code === "BUSY";
/** After so many failures of several texts at once, each goes by itself. */
const PATIENCE = 2;

export interface SaverOptions {
  postId: string;
  ready: () => Ready | null;
  texts: PostTexts;
  /** Brings what the device has up to date. */
  keep: () => void;
  changed: () => void;
}

export type Saver = ReturnType<typeof createSaver>;

export function createSaver(options: SaverOptions) {
  const { postId, ready, texts, keep, changed } = options;
  const find = () => ready()?.posts.find(({ id }) => id === postId);
  const isThere = () => ready()?.online ?? false;
  let revision = texts.post().state.contentRevision;
  /** A passing trouble that holds up everything. */
  let trouble: Refusal | null = null;
  let failures = 0;
  /** The approval that one has agreed to take back. */
  let agreedTo: string | null = null;
  let isRunning = false;
  let isComposing = false;
  /** Since when a save waits for the end of a word. */
  let waitsSince: number | null = null;
  let isClosed = false;
  /** Offline or signed out, when it last looked. */
  let isAway = !isThere();

  /** What the next change is made on. */
  const on = (): SeenWithPlaces => ({
    ...seenIn(texts.post().state),
    contentRevision: revision,
  });

  // ── how it stands ───────────────────────────────────────────────────────

  const isHeld = () => {
    const approval = approvalOf(texts.post().state);
    return approval !== null && approval !== agreedTo;
  };
  /** What could go to the server now. */
  const sendable = (): Field[] =>
    texts
      .unsaved()
      .filter(
        (field) =>
          !texts.isClash(field) &&
          !texts.refusalOf(field) &&
          (field === "brief" || !isHeld()),
      );

  function saving(): Saving {
    const open = texts.unsaved();
    if (open.length === 0) return { is: "saved" };
    // What asks somebody comes first, and stays while they type elsewhere.
    if (open.some(texts.isClash)) return { is: "clash" };
    const why = open.map(texts.refusalOf).find((one) => one !== undefined);
    if (why) return { is: "unsaved", why };
    if (isHeld() && open.some((field) => field !== "brief")) {
      return { is: "held" };
    }
    if (trouble) return { is: "unsaved", why: trouble };
    return { is: isRunning ? "saving" : "waiting" };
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

  // ── what others write ───────────────────────────────────────────────────

  /** False if the post is older than the one that is here. */
  function absorb(
    next: PostDoc,
    own?: Parameters<PostTexts["absorb"]>[1],
  ): boolean {
    if (!texts.absorb(next, own)) return false;
    revision = texts.post().state.contentRevision;
    // The field has to know before the next key.
    changed();
    return true;
  }

  /** Takes over what came while something was sent. */
  function catchUp(): boolean {
    const next = find();
    return next !== undefined && next !== texts.post() && absorb(next);
  }

  /** Looks if the post has changed. While something is sent, it waits. */
  function look() {
    if (isClosed || isRunning || isComposing) return;
    const isBack = isAway && isThere();
    isAway = !isThere();
    if (catchUp()) {
      keep();
      // Nothing is left that could still fail.
      if (texts.unsaved().length === 0) trouble = null;
      plan();
      changed();
    }
    if (isBack) retry();
  }

  // ── saving ──────────────────────────────────────────────────────────────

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
        keep();
        plan();
        changed();
      }
    });
    queue = running.catch(() => undefined);
    return running;
  }

  function fail(why: Refusal): "stop" {
    trouble = why;
    failures++;
    return "stop";
  }

  async function sendOne(
    send: Send,
  ): Promise<"done" | "again" | "failed" | "stop"> {
    const now = ready();
    if (!now || isClosed) return "stop";
    const { fields } = send;
    const those = fields.map((field) => [field, texts.word(field)] as const);
    texts.sending(fields);
    keep();
    changed();
    const answer = await send.run(now.actions, on());
    if (answer.ok) {
      trouble = null;
      failures = 0;
      if (typeof answer.value === "number") revision = answer.value;
      const next = find();
      const isOwn = next?.state.contentRevision === revision;
      // With this revision it is one's own text, whatever the server made of
      // it. A brief has none, and may be somebody else's again.
      const stored = next && isOwn ? textsOf(next.state) : {};
      for (const [field, text] of those) {
        texts.arrived(field, text, field === "brief" ? text : stored[field]);
      }
      if (next) absorb(next, isOwn ? "text" : "nothing");
      return "done";
    }
    const { error } = answer;
    if (error.code === "FAILED") {
      if (failures >= PATIENCE && fields.length > 1) texts.part(fields);
      fail(error);
      return "failed";
    }
    if (error.code === "BUSY") texts.notSent(fields);
    if (isPassing(error)) return fail(error);
    // Only after a failure it is open whether it arrived.
    texts.notSent(fields);
    if ("newer" in error) {
      const [post, was] = [texts.post(), revision];
      absorb(error.newer);
      catchUp();
      const isNewer = texts.post() !== post || revision !== was;
      return isNewer ? "again" : fail(WENT_BACK);
    }
    if (fields.length > 1) {
      texts.part(fields);
      return "again";
    }
    for (const [field, text] of those) texts.refuse(field, text, error);
    return "done";
  }

  /** Sends each text once, or until nothing is left that could be sent. */
  async function saveAll(isThorough: boolean) {
    clearTimers();
    const done = new Set<string>();
    /** The text at which the server has broken, and how often until then. */
    let broken: { key: string; why: Refusal | null; count: number } | null =
      null;
    catchUp();
    for (let tries = 0; ;) {
      const send = sendsFor(postId, sendable(), texts).find(
        ({ key }) => key !== broken?.key && (isThorough || !done.has(key)),
      );
      if (!send) break;
      const ended = tries < TRIES ? await sendOne(send) : fail(TOO_BUSY);
      if (ended === "stop") break;
      if (ended === "failed") {
        // The others may get through. If they don't either, it isn't the text.
        if (broken !== null) break;
        broken = { key: send.key, why: trouble, count: failures };
        continue;
      }
      if (ended === "again") tries++;
      else done.add(send.key);
    }
    if (broken) [trouble, failures] = [broken.why, broken.count];
    // After a trouble it tries again by itself, and never without a pause. Out
    // of reach of the server it waits until that is over.
    if (!trouble || isClosed) return;
    isAway = !isThere();
    if (isAway) return;
    const wait = AGAIN[Math.min(failures, AGAIN.length) - 1];
    againTimer = setTimeout(retry, wait);
  }

  type Timer = ReturnType<typeof setTimeout>;
  let pauseTimer: Timer | undefined;
  let mostTimer: Timer | undefined;
  let againTimer: Timer | undefined;
  function clearTimers() {
    for (const timer of [pauseTimer, mostTimer, againTimer]) {
      clearTimeout(timer);
    }
    mostTimer = undefined;
  }
  const save = () => {
    // Half a syllable of Japanese isn't worth saving. But many phones compose
    // every word, one after another, and theirs would never be saved.
    if (isComposing) {
      waitsSince ??= Date.now();
      if (Date.now() - waitsSince < MOST_COMPOSED) return plan();
    }
    waitsSince = null;
    void enqueue(() => saveAll(false));
  };
  /** Saves soon, if there is anything to save. */
  function plan() {
    if (isClosed || trouble || isRunning || sendable().length === 0) return;
    if (!ready()) {
      // Nobody is signed in. It goes on once they are.
      isAway = true;
      return;
    }
    clearTimeout(pauseTimer);
    pauseTimer = setTimeout(save, PAUSE);
    mostTimer ??= setTimeout(save, MOST);
  }
  function retry() {
    trouble = null;
    clearTimers();
    changed();
    if (texts.unsaved().length > 0) void enqueue(() => saveAll(false));
  }

  return {
    find,
    on,
    saving,
    isRunning: () => isRunning,
    absorb,
    catchUp,
    look,
    enqueue,
    saveAll,
    plan,
    retry,
    agree(approval: string | null) {
      agreedTo = approval;
      void enqueue(() => saveAll(false));
    },
    compose(isOn: boolean) {
      isComposing = isOn;
      if (!isOn) look();
    },
    /** Runs once everything is saved, or says why something isn't. */
    onceSaved: <T>(task: () => Answering<T>): Answering<T> =>
      enqueue(async () => {
        await saveAll(true);
        const saved = savedOrWhy();
        if (!saved.ok) return saved;
        const answer = await task();
        catchUp();
        return answer;
      }),
    close() {
      isClosed = true;
      clearTimers();
    },
  };
}

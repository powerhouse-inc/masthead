/**
 * What one person is writing into one post: the words on the screen, what the
 * server has of them, and everything in between. It saves by itself, joins what
 * others have written meanwhile, and gives no word away: whatever isn't saved
 * is kept on the device and is in sight.
 *
 * It knows no React. `drafts.tsx` keeps one for each post that is open.
 */
import type {
  Answer,
  Answering,
  PostDoc,
  Refusal,
  Revised,
} from "../../lib/newsroom.js";
import { revisionAfter } from "../../lib/revision.js";
import { isSaved, type Field } from "../../lib/words.js";
import type { DraftOptions, DraftView, Kept, Saving } from "./draft-types.js";
import type { Choice } from "./merge.js";
import { sendsFor, type Send } from "./sends.js";
import { createTexts } from "./texts.js";

export type {
  DraftView,
  Kept,
  Leftover,
  Saving,
  Shift,
} from "./draft-types.js";
export { isLocked } from "./texts.js";

/** After this long without a key it saves, and at the latest after `MOST`. */
const PAUSE = 800;
const MOST = 6000;
/** How long to wait before trying again after a failure. */
const AGAIN = [4000, 10_000, 30_000, 60_000];
/** So many conflicts in a row, and it takes a break. */
const TRIES = 8;

const refusal = (message: string): { ok: false; error: Refusal } => ({
  ok: false,
  error: { code: "REFUSED", message },
});
const DONE = { ok: true, value: undefined } as const;

/** It may work in a moment, without anybody changing the text. */
const isPassing = ({ code }: Refusal) =>
  code === "OFFLINE" || code === "FAILED" || code === "SIGNED_OUT";

export type Draft = ReturnType<typeof createDraft>;

export function createDraft({ postId, ready, keep }: DraftOptions) {
  const find = () => ready()?.posts.find(({ id }) => id === postId);
  const first = find();
  if (!first) throw new Error(`There is no post ${postId}.`);
  const texts = createTexts(first, () => ready()?.me.id ?? "");
  let revision = first.state.contentRevision;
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

  // ── how it stands ───────────────────────────────────────────────────────

  const isHeld = () => {
    const { status, approvedAt } = texts.post().state;
    return status === "APPROVED" && approvedAt !== consentedTo;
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
    if (trouble) return { is: "unsaved", why: trouble };
    if (sendable().length > 0) return { is: isRunning ? "saving" : "waiting" };
    if (open.some(texts.isClash)) return { is: "clash" };
    const why = open.map(texts.refusalOf).find((one) => one !== undefined);
    return why ? { is: "unsaved", why } : { is: "held" };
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

  function view(): DraftView {
    current ??= { post: texts.post(), saving: saving(), ...texts.parts() };
    return current;
  }
  function changed() {
    current = null;
    for (const listener of [...listeners]) listener();
  }
  function keepNow() {
    const now = ready();
    // Once somebody has signed out, nothing of theirs is written any more.
    if (!isClosed && now) keep(texts.toKeep(Date.now() + now.offset));
  }
  /** After one's own change to the texts. */
  function touched() {
    keepNow();
    if (sendable().length > 0) plan();
    changed();
  }

  // ── what others write ───────────────────────────────────────────────────

  function absorb(next: PostDoc, quietly = false) {
    texts.absorb(next, quietly);
    revision = texts.post().state.contentRevision;
  }

  /** Takes over what came while something was sent. */
  function catchUp() {
    const next = find();
    if (next && next !== texts.post()) absorb(next);
  }

  /** Looks if the post has changed. While something is sent, it waits. */
  function look() {
    if (isClosed || isRunning || isComposing) return;
    const next = find();
    if (!next) return;
    const isNew = next !== texts.post();
    const isBack = trouble?.code === "OFFLINE" && ready()?.online;
    if (!isNew && !isBack) return;
    if (isNew) {
      absorb(next);
      keepNow();
      // Nothing is left that could still fail.
      if (texts.unsaved().length === 0) trouble = null;
    }
    if (isBack) retry();
    else if (sendable().length > 0 && !trouble) plan();
    changed();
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
        if (isClosed || trouble) {
          keepNow();
          changed();
        } else touched();
      }
    });
    queue = running.catch(() => undefined);
    return running;
  }

  async function sendOne(send: Send): Promise<"done" | "again" | "stop"> {
    const now = ready();
    if (!now || isClosed) return "stop";
    const { fields } = send;
    const those = fields.map((field) => [field, texts.word(field)] as const);
    texts.sending(fields);
    keepNow();
    changed();
    const answer = await send.run(now.actions, revision);
    if (answer.ok) {
      trouble = null;
      failures = 0;
      if (typeof answer.value === "number") revision = answer.value;
      for (const [field, text] of those) texts.arrived(field, text);
      const next = find();
      if (next) absorb(next, next.state.contentRevision === revision);
      return "done";
    }
    const { error } = answer;
    // Only a failure leaves open whether it arrived.
    if (error.code !== "FAILED") texts.notSent(fields);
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
    for (const [field, text] of those) texts.refuse(field, text, error);
    return "done";
  }

  /** Sends each text once, or until nothing is left that could be sent. */
  async function saveAll(isThorough: boolean) {
    clearTimers();
    const done = new Set<string>();
    catchUp();
    for (let tries = 0; tries < TRIES;) {
      const send = sendsFor(postId, sendable(), texts).find(
        ({ key }) => isThorough || !done.has(key),
      );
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
    if (texts.unsaved().length > 0) void enqueue(() => saveAll(false));
  }

  /** Runs once everything is saved, or says why something isn't. */
  const onceSaved = <T>(task: () => Answering<T>): Answering<T> =>
    enqueue(async () => {
      await saveAll(true);
      const saved = savedOrWhy();
      if (!saved.ok) return saved;
      const answer = await task();
      catchUp();
      return answer;
    });

  // ── what a screen does with it ──────────────────────────────────────────

  function write(field: Field, text: string) {
    if (texts.write(field, text)) touched();
  }
  const andBack = (back: () => void) => () => {
    back();
    touched();
  };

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
    isSaved: () =>
      texts.unsaved().length === 0 && texts.leftovers().length === 0,

    /** While letters are put together, nothing may change the text. */
    compose(isOn: boolean) {
      isComposing = isOn;
      if (!isOn) look();
    },

    /** Saves at once, and says if anything is left. */
    flush: (): Promise<Answer> =>
      saving().is === "saved" && !isRunning
        ? Promise.resolve(DONE)
        : onceSaved(() => Promise.resolve(DONE)),

    /**
     * Any other change of the post, after the text is saved and before anything
     * else is. After a conflict it is made again, on the newer post, unless it
     * takes away a text that is no longer the one on the screen.
     */
    change<T>(
      task: (revision: number, post: PostDoc) => Answering<T>,
      { takesAway }: { takesAway?: Field } = {},
    ): Answering<T> {
      const seen = takesAway && texts.word(takesAway);
      return enqueue(async () => {
        await saveAll(true);
        for (let tries = 1; ; tries++) {
          if (takesAway && !isSaved(takesAway, seen, texts.saved(takesAway))) {
            return refusal(
              "Somebody has just changed this text. Read it, then try again.",
            );
          }
          const answer = await task(revision, texts.post());
          const next = find();
          if (answer.ok) {
            const newest = next ?? texts.post();
            const now = revisionOf(answer.value, revision, newest);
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
      const { status, approvedAt } = texts.post().state;
      return onceSaved(async () => {
        const now = texts.post().state;
        return now.status === status && now.approvedAt === approvedAt
          ? task()
          : refusal("Somebody was faster. Look where the post is now.");
      });
    },

    /** An upload takes its time, and saving goes on meanwhile. */
    async upload<T extends { mediaId: string }>(
      task: () => Answering<T>,
    ): Answering<T> {
      const answer = await task();
      await enqueue(() => {
        catchUp();
        if (answer.ok) texts.forgetFile(answer.value.mediaId);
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
      const seen = texts.foreign();
      return onceSaved(async () =>
        texts.news().length > 0 || texts.foreign() !== seen
          ? refusal("The post has changed. Read what is new first.")
          : task(texts.post()),
      );
    },

    /** One has seen what the others have changed. */
    read: () => {
      texts.read();
      changed();
    },

    /**
     * Decides a clash, as long as it is still the one that was `seen`. Ends in
     * the way back.
     */
    settle(
      field: Field,
      clash: number,
      choice: Choice,
      seen?: string,
    ): () => void {
      const theirs = view().clashes.get(field)?.clashes.at(clash)?.theirs;
      if (seen !== undefined && seen !== theirs) return () => undefined;
      const back = texts.settle(field, clash, choice);
      touched();
      return andBack(back);
    },

    /** Agrees that the change takes the approval back. */
    consent: () => {
      consentedTo = texts.post().state.approvedAt ?? null;
      changed();
      void enqueue(() => saveAll(false));
    },

    /** Takes one's unsaved words out of the text. Ends in the way back. */
    revert(): () => void {
      const mine = texts.revert();
      touched();
      return () => mine.forEach(([field, text]) => write(field, text));
    },

    stillNew: texts.stillNew,

    /** Puts words of an earlier session back in, or beside the text. */
    async takeIn(kept: Kept) {
      await enqueue(() => saveAll(true));
      texts.takeIn(kept);
      touched();
    },

    /** Throws leftover words away. Ends in the way back. */
    drop(field: Field, text?: string): () => void {
      const back = texts.drop(field, text);
      touched();
      return andBack(back);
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

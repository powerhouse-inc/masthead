/**
 * What one person is writing into one post: the words on the screen, what the
 * server has of them, and everything in between. It joins what others have
 * written meanwhile, and gives no word away: whatever isn't saved is kept on
 * the device and is in sight.
 *
 * What somebody presses is about what they have before them, which may be older
 * than what is here. So the screen says what it has drawn: see `saw`.
 *
 * It knows no React. `open-drafts.ts` keeps one for each post that is open.
 */
import { isAsRead } from "../../lib/as-read.js";
import type {
  Answer,
  Answering,
  PostDoc,
  Revised,
  SeenWithPlaces,
} from "../../lib/newsroom.js";
import { arePlacesAsSeen, revisionAfter, seenIn } from "../../lib/revision.js";
import { isSaved, wordsOf, type Field } from "../../lib/words.js";
import {
  approvalOf,
  type ChangeOptions,
  type DraftOptions,
  type DraftView,
  type Kept,
} from "./draft-types.js";
import type { Choice, Clash } from "./merge.js";
import type { News } from "./news.js";
import { createSaver, DONE, refusal, TRIES } from "./saver.js";
import { createTexts, type Back } from "./texts.js";
import { asTyped } from "./typed.js";

export * from "./draft-types.js";
export { isLocked } from "./fields.js";

export type Draft = ReturnType<typeof createDraft>;

export function createDraft({ postId, ready, keep, again }: DraftOptions) {
  const now = ready();
  const first = now?.posts.find(({ id }) => id === postId);
  if (!now || !first) throw new Error(`There is no post ${postId}.`);
  const me = now.me.id;
  let { offset } = now;
  const texts = createTexts(first, () => me);
  let isKept = true;
  let isClosed = false;
  let current: DraftView | null = null;
  let drawn: DraftView | null = null;
  const listeners = new Set<() => void>();

  function changed() {
    current = null;
    for (const listener of [...listeners]) listener();
  }
  function keepNow() {
    offset = ready()?.offset ?? offset;
    isKept = keep(texts.toKeep(Date.now() + offset));
  }
  const saver = createSaver({ postId, ready, texts, keep: keepNow, changed });
  const { absorb, catchUp, enqueue, onceSaved } = saver;

  function view(): DraftView {
    current ??= {
      post: texts.post(),
      saving: saver.saving(),
      isKept,
      foreign: texts.foreign(),
      ...texts.parts(),
    };
    return current;
  }
  /** What the person has before them. */
  const seenNow = () => drawn ?? view();

  /** After one's own change to the texts. */
  function touched() {
    keepNow();
    saver.plan();
    changed();
  }
  function restore(back: Back) {
    back(texts);
    touched();
  }
  /** An Undo may be pressed once the screen, and with it this draft, is gone. */
  const andBack = (back: Back) => () => {
    const open = isClosed ? again?.() : null;
    if (open) open.restore(back);
    else restore(back);
  };

  return {
    postId,
    view,
    /** What is on the screen now. Whatever is pressed is about that. */
    saw: (shown: DraftView) => {
      drawn = shown;
    },
    /** The approval that the person knows of. */
    approval: () => approvalOf(seenNow().post.state),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    look: () => saver.look(),
    /** `before` is the text that the field had before the key. */
    write(field: Field, text: string, before?: string) {
      if (texts.write(field, text, before)) touched();
    },
    /** Puts another text in the place of the one that was `seen`. */
    replace(field: Field, text: string, seen: string): () => void {
      const back = texts.replace(field, text, seen);
      touched();
      return andBack(back);
    },
    restore,
    /** Somebody asks for it, so what was refused goes once more, too. */
    retry: () => {
      texts.tryAgain();
      saver.retry();
    },
    /** What isn't saved, as the device keeps it. */
    kept: () => texts.toKeep(Date.now() + offset),
    isSaved: () =>
      texts.unsaved().length === 0 && texts.leftovers().length === 0,

    /** While letters are put together, nothing is saved or taken over. */
    compose: (isOn: boolean) => saver.compose(isOn),

    /** Saves at once, and says if anything is left. */
    flush: (): Promise<Answer> =>
      saver.saving().is === "saved" && !saver.isRunning()
        ? Promise.resolve(DONE)
        : onceSaved(() => Promise.resolve(DONE)),

    /**
     * Any other change of the post, after the text is saved and before anything
     * else is. After a conflict it is made again, on the newer post, unless
     * - it takes away a text that is no longer the one on the screen, or
     * - the post was approved meanwhile, and the change would take that back.
     *
     * An Undo can come once this draft is closed. Then the open one makes it, so
     * that it waits for what is being saved there.
     */
    change<T>(
      task: (on: SeenWithPlaces, post: PostDoc) => Answering<T>,
      options: ChangeOptions = {},
    ): Answering<T> {
      const { takesAway, approval = approvalOf(seenNow().post.state) } =
        options;
      const { seen = takesAway && seenNow().words[takesAway] } = options;
      const open = isClosed ? again?.() : null;
      if (open) return open.change(task, { ...options, approval });
      // In a clash the screen has another version, which isn't in one's own.
      const before =
        takesAway &&
        options.seen === undefined &&
        !seenNow().clashes.has(takesAway)
          ? wordsOf(seenNow().post.state)[takesAway]
          : seen;
      return enqueue(async () => {
        /** What one had seen of it: on the screen, or as it is saved. */
        const known = [seen, before];
        await saver.saveAll(true);
        for (let tries = 1; ; tries++) {
          const { state } = texts.post();
          // Words of one's own that aren't saved go along, and stay in sight.
          const now = takesAway && texts.saved(takesAway);
          if (takesAway && !known.some((one) => isSaved(takesAway, one, now))) {
            return refusal(
              "Somebody has just changed this text. Read it, then try again.",
            );
          }
          if (approvalOf(state) !== null && approvalOf(state) !== approval) {
            return refusal(
              "The post has just been approved, and this would take that back. If you still want it, do it again.",
            );
          }
          const on = saver.on();
          const answer = await task(on, texts.post());
          const next = saver.find();
          if (answer.ok) {
            const newest = next ?? texts.post();
            const now = revisionOf(answer.value, on.contentRevision, newest);
            const isOwn = next?.state.contentRevision === now;
            if (next) absorb(next, isOwn ? "all" : "nothing");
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
      const { status, approvedAt } = seenNow().post.state;
      return onceSaved(async () => {
        const now = texts.post().state;
        const isSame = now.status === status && now.approvedAt === approvedAt;
        return isSame
          ? task()
          : refusal("Somebody was faster. Look where the post is now.");
      });
    },

    /**
     * Asks for a review of exactly the text and the places on the screen when it
     * was pressed, and of one's own words, which are saved first.
     */
    submit(task: (on: SeenWithPlaces) => Answering): Answering {
      const { post, foreign } = seenNow();
      const { seenPlaces } = seenIn(post.state);
      return this.step(() =>
        texts.foreign() === foreign &&
        arePlacesAsSeen(texts.post().state, seenPlaces)
          ? task(saver.on())
          : Promise.resolve(
              refusal("The post has changed. Look at it again, then ask."),
            ),
      );
    },

    /**
     * An upload takes its time, and saving goes on meanwhile. If the post was
     * approved until then, the file isn't added before somebody has agreed.
     */
    async upload<T extends { mediaId: string }>(
      task: (seenReviews: number) => Answering<T>,
    ): Answering<T> {
      const known = approvalOf(seenNow().post.state);
      let { length } = seenNow().post.state.reviews;
      for (let tries = 1; ; tries++) {
        const answer = await task(length);
        await enqueue(() => {
          catchUp();
          if (answer.ok) texts.forgetFile(answer.value.mediaId);
          return Promise.resolve();
        });
        if (answer.ok || !("newer" in answer.error)) return answer;
        const { state } = texts.post();
        const approval = approvalOf(state);
        if (approval !== null && approval !== known) {
          return refusal(
            "The post was approved while the file was on its way. With it, somebody has to approve the post again.",
          );
        }
        // Another review, such as the first of two approvals, is no question.
        if (tries >= TRIES) return answer;
        ({ length } = state.reviews);
      }
    },

    /**
     * An approval, which is about exactly the post that the page had `measured`
     * as read when it was pressed. If anything differs from that, whoever has
     * changed it, now or once one's own words are saved, it isn't given, and the
     * person has to look first. `task` gets that post and must not ask for a
     * newer one, however often it has to be signed.
     */
    judge<T>(
      measured: PostDoc,
      task: (read: PostDoc) => Answering<T>,
    ): Answering<T> {
      const { foreign } = seenNow();
      const isMeasured = (words = view().words) =>
        isAsRead(measured, asTyped({ post: texts.post(), words }, me));
      const no = () => refusal("The post has changed. Read what is new first.");
      if (!isMeasured()) return Promise.resolve(no());
      return onceSaved(async () => {
        const post = texts.post();
        const isRead =
          texts.news().length === 0 &&
          texts.foreign() === foreign &&
          // What is in the fields, and what the server has of it.
          isMeasured() &&
          isMeasured(wordsOf(post.state));
        return isRead ? task(post) : no();
      });
    },

    /**
     * A no to the text as it is by now. Nobody has to read all of it before, and
     * nothing goes out by it. One's own words are saved first.
     */
    sendBack: <T>(task: (read: PostDoc) => Answering<T>): Answering<T> =>
      onceSaved(() => task(texts.post())),

    /** One has read these news, and none that came after them. */
    read: (seen: readonly News[] = seenNow().news) => {
      texts.read(seen);
      changed();
    },

    /**
     * Decides a clash, as long as it is still the one that was `seen`. Ends in
     * the way back, or in null if it isn't.
     */
    settle(
      field: Field,
      seen: Pick<Clash, "mine" | "theirs">,
      choice: Choice,
    ): (() => void) | null {
      const back = texts.settle(field, seen, choice);
      if (!back) return null;
      touched();
      return andBack(back);
    },

    /** Agrees that the change takes the approval back. */
    consent: () => saver.agree(approvalOf(seenNow().post.state)),

    /** Takes one's unsaved words out of the text. Ends in the way back. */
    revert(): () => void {
      const back = texts.revert();
      touched();
      return andBack(back);
    },

    stillNew: texts.stillNew,

    /**
     * Puts words of an earlier session back in, or beside the text. Ends in
     * whether the device has them all, or the server.
     */
    async takeIn(kept: Kept): Promise<boolean> {
      await enqueue(() => saver.saveAll(true));
      texts.takeIn(kept);
      touched();
      return isKept;
    },

    /** Throws leftover words away. Ends in the way back. */
    drop(field: Field, text?: string): () => void {
      const back = texts.drop(field, text);
      touched();
      return andBack(back);
    },

    /** Words that an Undo can't bring back into the post, beside it. */
    putAside(field: Field, text: string) {
      andBack((texts) => texts.leaveAgain([{ field, text, why: "undone" }]))();
    },

    /** Stops. What isn't saved stays on the device. */
    close() {
      keepNow();
      isClosed = true;
      saver.close();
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

/**
 * Makes posts and ideas of what is in the tray. It needs no screen: whoever
 * sends something may leave, and what comes of it is in the tray.
 */
import {
  createOnce,
  freshAttempt,
  withoutOurs,
  type Attempt,
  type Wanted,
} from "./create-once.js";
import { freeSlots } from "./gaps.js";
import { sameChoice, wantedFrom, type NewDraft } from "./new-draft.js";
import { SLOTS_AHEAD, type FreeSlot } from "./new-slot.js";
import type {
  Answer,
  CreatedPost,
  PostDoc,
  Refusal,
  Snapshot,
} from "./newsroom.js";
import { newNonce } from "./once.js";
import { refusalOf } from "./refusals.js";
import { roomOf, type Room } from "./room.js";
import {
  changeDraft,
  changeIdea,
  itemOf,
  takeLine,
  takenBy,
  type TrayStore,
} from "./tray.js";

const STILL_HERE =
  "What you chose is still here. Try again: it never makes a second post.";

/** A try can fail after it has worked, so this doesn't say that it hasn't. */
const draftSays = ({ code, message }: Refusal): string =>
  code === "FAILED"
    ? `We couldn’t hear whether that worked. ${STILL_HERE}`
    : code === "OFFLINE"
      ? `You are offline. ${STILL_HERE}`
      : message;

const ideaSays = ({ code, message }: Refusal): string =>
  code === "FAILED"
    ? "We couldn’t hear whether that worked."
    : code === "OFFLINE"
      ? "You are offline."
      : message;

/** Once it may be a post, only an answer can say more. */
const endOf = (refusal: Refusal, attempt: Attempt, wasUnheard: boolean) =>
  wasUnheard || refusal.code === "FAILED" || attempt.postId !== null
    ? ("unheard" as const)
    : ("refused" as const);

export interface Outbox {
  /** Null if it is on its way already, or gone. */
  sendDraft(id: string): Promise<Answer<CreatedPost> | null>;
  /** Makes an idea of what is typed in the line. Null if there is nothing. */
  saveLine(): Promise<Answer<CreatedPost> | null>;
  /** Ideas are saved one after another, so they keep their order. */
  saveIdea(title: string): Promise<Answer<CreatedPost> | null>;
  retryIdea(id: string): Promise<Answer<CreatedPost> | null>;
}

/** The slots that a draft can have: not those that others are about to get. */
export const freeFor = (
  /** Without the post that an earlier try of this draft may have made. */
  others: readonly PostDoc[],
  taken: readonly number[],
  room: Room,
  now: number,
): FreeSlot[] =>
  freeSlots(others, room, now, SLOTS_AHEAD).filter(
    ({ at }) => !taken.includes(at),
  );

export function createOutbox(
  latest: () => Snapshot,
  tray: TrayStore,
  /** Whose tray it is. Nothing in it is sent under another name. */
  owner: string,
): Outbox {
  const own = (): Snapshot => {
    const now = latest();
    const isOwn = now.status !== "ready" || now.me.id === owner;
    return isOwn ? now : { status: "loading" };
  };
  /** What the draft asks for at this moment. */
  function wantedNow(draft: NewDraft) {
    const ready = own();
    if (ready.status !== "ready") return null;
    const room = roomOf(ready);
    const now = Date.now() + ready.offset;
    const others = withoutOurs(ready.posts, draft.attempt, owner);
    const taken = takenBy(tray.get(), draft.id);
    const free = freeFor(others, taken, room, now);
    return wantedFrom(draft, free, room, now);
  }
  /** Actions don't throw. If one does, nobody should wait for it forever. */
  const make = (
    wanted: Wanted,
    attempt: Attempt,
    keep: (attempt: Attempt) => void,
  ): Promise<Answer<CreatedPost>> =>
    createOnce(own, wanted, attempt, keep).catch((error: unknown) => {
      console.error(error);
      return { ok: false, error: refusalOf({ code: "FAILED" }) };
    });

  async function sendDraft(id: string) {
    const item = itemOf(tray.get(), id);
    if (!item || item.state === "sending") return null;
    const wasUnheard = item.state === "unheard";
    tray.set((all) => changeDraft(all, id, { state: "sending", why: null }));
    let { draft } = item;
    for (;;) {
      const wanted = wantedNow(draft);
      const answer: Answer<CreatedPost> = wanted
        ? await make(wanted, { ...draft.attempt }, (attempt) =>
            tray.set((all) => {
              const now = itemOf(all, id)?.draft;
              if (!now) return all;
              const tried = { ...now, attempt: { ...attempt } };
              return changeDraft(all, id, { draft: tried });
            }),
          )
        : { ok: false, error: refusalOf({ code: "SIGNED_OUT" }) };
      const now = itemOf(tray.get(), id)?.draft;
      if (!now) return answer;
      if (answer.ok && !sameChoice(now, draft)) {
        // It was changed while it was on its way.
        draft = now;
        continue;
      }
      if (answer.ok) {
        tray.made(id);
      } else {
        const state = endOf(answer.error, now.attempt, wasUnheard);
        const why = draftSays(answer.error);
        tray.set((all) => changeDraft(all, id, { state, why }));
      }
      return answer;
    }
  }

  const sendIdea = (id: string, wasUnheard: boolean) =>
    tray.inTurn(async () => {
      const item = tray.get().ideas.find((idea) => idea.id === id);
      if (!item) return null;
      const attempt = { ...item.attempt };
      const answer = await make(
        {
          title: item.title,
          brief: "",
          status: "IDEA",
          destinations: [],
          slot: null,
        },
        attempt,
        (tried) =>
          tray.set((all) => changeIdea(all, id, { attempt: { ...tried } })),
      );
      if (answer.ok) {
        tray.made(id);
      } else {
        const state = endOf(answer.error, attempt, wasUnheard);
        const why = ideaSays(answer.error);
        tray.set((all) => changeIdea(all, id, { state, why }));
      }
      return answer;
    });

  return {
    sendDraft,
    saveLine() {
      const [next, idea] = takeLine(tray.get());
      tray.set(() => next);
      return idea ? sendIdea(idea.id, false) : Promise.resolve(null);
    },
    saveIdea(title) {
      const id = newNonce();
      const attempt = freshAttempt();
      const idea = { id, title, attempt, state: "sending", why: null } as const;
      tray.set((all) => ({ ...all, ideas: [...all.ideas, idea] }));
      return sendIdea(id, false);
    },
    retryIdea(id) {
      const item = tray.get().ideas.find((idea) => idea.id === id);
      if (!item || item.state === "sending") return Promise.resolve(null);
      tray.set((all) => changeIdea(all, id, { state: "sending", why: null }));
      return sendIdea(id, item.state === "unheard");
    },
  };
}

/** The new post on the screen: kept while it is chosen, and then made once. */
import { useCallback, useMemo, useRef, useState } from "react";
import { createOnce, sameWish, withoutOurs } from "../../lib/create-once.js";
import { freeSlots } from "../../lib/gaps.js";
import { forGood, forTheTab, keep, readKept } from "../../lib/kept.js";
import { openDraft, wantedFrom, type NewDraft } from "../../lib/new-draft.js";
import { isLastTime, isNewDraft } from "../../lib/new-draft-kept.js";
import type { Answer, CreatedPost, Refusal } from "../../lib/newsroom.js";
import { presetIn } from "../../lib/presets.js";
import { hrefOf, type Place } from "../../lib/place.js";
import { useMounted } from "../../lib/use-mounted.js";
import {
  useAct,
  useLatest,
  useMinute,
  useReady,
  useRoom,
  wordsOf,
} from "../../lib/use-newsroom.js";
import { goTo } from "../../lib/use-place.js";
import { useToaster } from "../../ui/index.js";

/** So many weeks ahead there is always one for every kind of post. */
const SLOTS_AHEAD = 60;

const STILL_HERE =
  "What you chose is still here. Try again: it never makes a second post.";

/** A try can fail after it has worked, so this doesn't say that it hasn't. */
export const failedSays = (refusal: Refusal): string =>
  refusal.code === "FAILED"
    ? `We couldn’t hear whether that worked. ${STILL_HERE}`
    : refusal.code === "OFFLINE"
      ? `You are offline. ${STILL_HERE}`
      : wordsOf(refusal);

export function useDraft(place: Place) {
  const { publication, posts } = useReady();
  const room = useRoom();
  const now = useMinute();
  const latest = useLatest();
  const { act, isBusy } = useAct();
  const { say } = useToaster();
  const isMounted = useMounted();
  const owner = `${publication.id}:${room.me.id}`;
  const keys = {
    draft: `masthead:new:${owner}`,
    last: `masthead:last-post:${owner}`,
  };

  const [opened, setOpened] = useState(() =>
    openDraft({
      place,
      kept: readKept(forTheTab, keys.draft, isNewDraft),
      last: readKept(forGood, keys.last, isLastTime),
      room,
    }),
  );
  const [refused, setRefused] = useState<string | null>(null);
  const current = useRef(opened.draft);
  const isMaking = useRef(false);
  const { draft } = opened;

  const put = useCallback(
    (next: NewDraft, isBack?: boolean) => {
      current.current = next;
      keep(forTheTab, `masthead:new:${owner}`, next);
      setOpened((before) => ({
        draft: next,
        notes: [],
        isBack: isBack ?? before.isBack,
      }));
      setRefused(null);
    },
    [owner],
  );
  const change = useCallback(
    (to: Partial<NewDraft> | ((draft: NewDraft) => NewDraft)) =>
      put(
        typeof to === "function"
          ? to(current.current)
          : { ...current.current, ...to },
      ),
    [put],
  );

  function startOver() {
    const before = current.current;
    const last = readKept(forGood, keys.last, isLastTime);
    put(openDraft({ place, kept: null, last, room }).draft, false);
    // As if nobody had touched it.
    keep(forTheTab, keys.draft, null);
    say({ text: "Started over.", undo: () => put(before, true) });
  }

  // An earlier try may have made the post already, and taken the slot with it.
  const others = useMemo(
    () => withoutOurs(posts, draft.attempt, room.me.id),
    [posts, draft.attempt, room.me.id],
  );
  const free = useMemo(
    () => freeSlots(others, room, now, SLOTS_AHEAD),
    [others, room, now],
  );

  /** One try. Whatever is changed while it is on its way goes after it. */
  async function send(): Promise<Answer<CreatedPost>> {
    const { attempt } = current.current;
    const wanted = wantedFrom(current.current, free, room, now);
    const answer = await createOnce(latest, wanted, { ...attempt }, (tried) => {
      current.current = { ...current.current, attempt: { ...tried } };
      keep(forTheTab, keys.draft, current.current);
    });
    const isChanged = !sameWish(
      wanted,
      wantedFrom(current.current, free, room, now),
    );
    return answer.ok && isChanged ? send() : answer;
  }

  async function make() {
    if (isMaking.current) return;
    isMaking.current = true;
    setRefused(null);
    const answer = await act(send, {
      refused: (refusal) => setRefused(failedSays(refusal)),
    });
    isMaking.current = false;
    const made = current.current;
    if (!answer.ok) {
      setOpened((before) => ({ ...before, draft: made }));
      return;
    }
    keep(forTheTab, keys.draft, null);
    // A slot decides for itself, which says nothing about what is usual.
    if (made.opened === null) {
      keep(forGood, keys.last, {
        presetId: presetIn(made.places, room)?.id ?? null,
        places: made.places,
        isLater: made.when.kind === "later",
      });
    }
    const { postId, withoutSlot } = answer.value;
    if (withoutSlot) {
      const text = `Your post is there, but without a slot. ${withoutSlot.message}`;
      say({ text, isRefusal: true });
    }
    if (isMounted()) goTo(hrefOf("post", postId), true);
    else if (!withoutSlot) say({ text: "Your new post is there." });
  }

  return { ...opened, change, startOver, make, isBusy, refused, others, free };
}

export type DraftDesk = ReturnType<typeof useDraft>;

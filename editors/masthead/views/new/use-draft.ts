/** The new post on the screen, and what this person has begun besides. */
import { useCallback, useMemo, useRef, useState } from "react";
import { withoutOurs } from "../../lib/create-once.js";
import { freeSlots } from "../../lib/gaps.js";
import { forGood, keep, readKept } from "../../lib/kept.js";
import { openDraft, type NewDraft } from "../../lib/new-draft.js";
import { SLOTS_AHEAD } from "../../lib/new-slot.js";
import { isLastTime } from "../../lib/new-draft-kept.js";
import { presetIn } from "../../lib/presets.js";
import { hrefOf, type Place } from "../../lib/place.js";
import {
  draftFor,
  dropDraft,
  itemOf,
  putDraft,
  type DraftItem,
} from "../../lib/tray.js";
import { draftSays } from "../../lib/tray-words.js";
import { useMounted } from "../../lib/use-mounted.js";
import { useMinute, useReady, useRoom } from "../../lib/use-newsroom.js";
import { goTo, isHere } from "../../lib/use-place.js";
import { BACK, useTray } from "../../lib/use-tray.js";
import { useToaster } from "../../ui/index.js";

/** By then the post is open, if nothing has come in between. */
const GONE = 1000;

export function useDraft(place: Place) {
  const { publication, posts } = useReady();
  const room = useRoom();
  const now = useMinute();
  const { tray, outbox, drafts } = useTray();
  const { say } = useToaster();
  const isMounted = useMounted();
  const me = room.me.id;
  const lastKey = `masthead:last-post:${publication.id}:${me}`;

  const open = (kept: NewDraft | null) =>
    openDraft({
      place,
      kept,
      last: readKept(forGood, lastKey, isLastTime),
      room,
    });
  const [opened, setOpened] = useState(() => open(draftFor(tray.get())));
  const current = useRef(opened.draft);
  const { draft } = opened;
  const item = itemOf({ drafts, ideas: [], line: "" }, draft.id);

  const show = useCallback((next: ReturnType<typeof openDraft>) => {
    current.current = next.draft;
    setOpened(next);
  }, []);
  const change = useCallback(
    (to: Partial<NewDraft> | ((draft: NewDraft) => NewDraft)) => {
      const before = current.current;
      const next = typeof to === "function" ? to(before) : { ...before, ...to };
      current.current = next;
      tray.set((all) => putDraft(all, next));
      setOpened(({ isBack }) => ({ draft: next, notes: [], isBack }));
    },
    [tray],
  );

  // An earlier try may have made the post already, and taken the slot with it.
  const attempt = item?.draft.attempt ?? draft.attempt;
  const others = useMemo(
    () => withoutOurs(posts, attempt, me),
    [posts, attempt, me],
  );
  const free = useMemo(
    () => freeSlots(others, room, now, SLOTS_AHEAD),
    [others, room, now],
  );

  /** Sends what is on the screen. It goes on without the screen. */
  async function make() {
    const { id } = current.current;
    if (itemOf(tray.get(), id)?.state === "sending") return;
    tray.set((all) => putDraft(all, current.current));
    const answer = await outbox.sendDraft(id);
    if (answer === null) return;
    const isShown = isMounted() && current.current.id === id;
    if (!answer.ok) {
      const failed = itemOf(tray.get(), id);
      if (isHere("new") || !failed) return;
      const { text } = draftSays({ ...failed, state: "refused" }, [], me);
      say({ text, isRefusal: true, link: BACK });
      return;
    }
    const made = isShown ? current.current : null;
    // A slot decides for itself, which says nothing about what is usual.
    if (made?.opened === null) {
      keep(forGood, lastKey, {
        presetId: presetIn(made.places, room)?.id ?? null,
        places: made.places,
        isLater: made.when.kind === "later",
      });
    }
    const { postId, withoutSlot } = answer.value;
    const href = hrefOf("post", postId);
    const link = isShown ? undefined : { label: "Open it", href };
    if (withoutSlot) {
      const text = `Your post is there, but without a slot. ${withoutSlot.message}`;
      say({ text, isRefusal: true, link });
    } else if (!isShown) {
      say({ text: "Your new post is there.", link });
    }
    if (!isShown) return;
    goTo(href, true);
    // Somebody may have turned round before the post was drawn.
    setTimeout(() => isMounted() && show(open(null)), GONE);
  }

  /** Puts one from the tray on the screen. What is there now stays in it. */
  function take({ draft: next }: DraftItem) {
    show({ draft: next, notes: [], isBack: false });
  }
  const back = (gone: DraftItem) =>
    tray.set((all) => ({ ...all, drafts: [...all.drafts, gone] }));

  return {
    ...opened,
    change,
    make,
    others,
    free,
    isBusy: item?.state === "sending",
    refused: item?.why ?? null,
    /** The post may be there already. */
    isUnheard: item?.state === "unheard",
    /** All that isn't on the screen. */
    beside: drafts.filter((one) => one.draft.id !== draft.id),
    /** Leaves the one on the screen in the tray, and begins another. */
    startAnother: () => show(open(null)),
    startOver: () => {
      tray.set((all) => dropDraft(all, draft.id));
      show(open(null));
      if (!item) return;
      const undo = () => {
        back(item);
        take(item);
      };
      say({ text: "Started over.", undo });
    },
    goOn: take,
    retry: (one: DraftItem) => {
      take(one);
      void make();
    },
    openPost: (one: DraftItem, postId: string) => {
      tray.set((all) => dropDraft(all, one.draft.id));
      goTo(hrefOf("post", postId));
    },
    drop: (one: DraftItem) => {
      tray.set((all) => dropDraft(all, one.draft.id));
      const isMaybe = one.state === "unheard";
      const text = isMaybe
        ? "If it got through, you find it on the board."
        : "It is thrown away.";
      say({ text, undo: () => back(one) });
    },
  };
}

export type DraftDesk = ReturnType<typeof useDraft>;

/** The new post on the screen, and what this person has begun besides. */
import { useMemo, useState, useSyncExternalStore } from "react";
import { aiDoor } from "../../lib/ai-door.js";
import { withoutOurs } from "../../lib/create-once.js";
import { keepIn, onDevice, readKept } from "../../lib/device.js";
import { openDraft } from "../../lib/new-draft.js";
import { isLastTime } from "../../lib/new-draft-kept.js";
import { presetIn } from "../../lib/presets.js";
import { hrefOf, type Place } from "../../lib/place.js";
import { begunIn, itemOf, takenBy, type DraftItem } from "../../lib/tray.js";
import { draftSays, thrownSays, type RowButton } from "../../lib/tray-words.js";
import { freeFor } from "../../lib/outbox.js";
import { roomOf } from "../../lib/room.js";
import { createSheet } from "../../lib/sheet.js";
import { quoted } from "../../lib/standing.js";
import { typeAhead } from "../../lib/type-ahead.js";
import { useMounted } from "../../lib/use-mounted.js";
import {
  useLatest,
  useMinute,
  useReady,
  useRoom,
} from "../../lib/use-newsroom.js";
import { goTo, isHere } from "../../lib/use-place.js";
import { BACK, useLeftInTabs, useTray } from "../../lib/use-tray.js";
import { useToaster } from "../../ui/index.js";

/** By then the post is open, if nothing has come in between. */
const GONE = 500;

export function useDraft(
  place: Place,
  /** The screen has begun anew, though nobody has come to it. */
  onFresh: () => void,
) {
  const { publication, posts } = useReady();
  const room = useRoom();
  const now = useMinute();
  const latest = useLatest();
  const { tray, outbox, drafts, ideas, line, isOwn, isKept } = useTray();
  useLeftInTabs(tray);
  const { say } = useToaster();
  const isMounted = useMounted();
  const me = room.me.id;
  const lastKey = `masthead:last-post:${publication.id}:${me}`;

  const [sheet] = useState(() =>
    createSheet({
      latest,
      tray,
      outbox,
      open(kept) {
        const ready = latest();
        return openDraft({
          place,
          kept,
          last: readKept(onDevice, lastKey, isLastTime),
          room: ready.status === "ready" ? roomOf(ready) : room,
        });
      },
    }),
  );
  const opened = useSyncExternalStore(sheet.subscribe, sheet.get);
  const { draft } = opened;
  const item = drafts.find((one) => one.draft.id === draft.id);
  const { id } = draft;

  const attempt = item?.draft.attempt ?? draft.attempt;
  const others = useMemo(
    () => withoutOurs(posts, attempt, me),
    [posts, attempt, me],
  );
  // As text, since the tray changes with every key and these hardly ever.
  const taken = takenBy({ drafts, ideas: [], line: "" }, id).join();
  const free = useMemo(() => {
    const times = taken === "" ? [] : taken.split(",").map(Number);
    return freeFor(others, times, room, now);
  }, [others, taken, room, now]);

  /** What was typed for a post that isn't there: its title, or its brief. */
  function keepTyped(typed: string) {
    const words = typed.trim();
    if (words === "") return;
    sheet.change((before) =>
      before.title.trim() === ""
        ? { ...before, title: words.replace(/\n+/g, " ") }
        : {
            ...before,
            brief: [before.brief.trim(), words].filter(Boolean).join("\n"),
          },
    );
  }

  /** Sends what is on the screen. It goes on without the screen. */
  async function make() {
    const { id: sent, start } = sheet.get().draft;
    // From here on, one writes.
    typeAhead.begin();
    const answer = await sheet.send();
    if (answer === null || !isOwn()) return void typeAhead.end();
    const isShown = isMounted() && sheet.get().draft.id === sent;
    if (!answer.ok) {
      keepTyped(typeAhead.end());
      const failed = itemOf(tray.get(), sent);
      if (isHere("new") || !failed) return;
      const { text } = draftSays(
        { ...failed, state: "refused" },
        { posts: [], room, now, mayStartAnother: false },
      );
      say({ text, isRefusal: true, link: BACK });
      return;
    }
    const made = isShown ? sheet.get().draft : null;
    // A slot decides for itself, which says nothing about what is usual.
    if (made?.opened === null) {
      keepIn(onDevice, lastKey, {
        presetId: presetIn(made.places, room)?.id ?? null,
        places: made.places,
        isLater: made.when.kind === "later",
      });
    }
    const { postId, withoutSlot } = answer.value;
    typeAhead.isFor(postId, isShown);
    // It stands there with its brief. Nothing is asked before a press.
    if (start === "ai") aiDoor.open(postId, "draft");
    const href = hrefOf("post", postId);
    const link = isShown ? undefined : { label: "Open it", href };
    const ready = latest();
    const post =
      ready.status === "ready"
        ? ready.posts.find(({ id }) => id === postId)
        : undefined;
    const name = post ? quoted(post) : "Your new post";
    if (withoutSlot) {
      const text = `${name} is there, but without a slot. ${withoutSlot.message}`;
      say({ text, isRefusal: true, link });
    } else if (!isShown) {
      say({ text: `${name} is there.`, link });
    }
    if (!isShown) return;
    goTo(href, true);
    // Somebody may have turned round before the post was drawn.
    setTimeout(() => {
      if (!isMounted()) return;
      sheet.fresh();
      onFresh();
    }, GONE);
  }

  return {
    ...opened,
    change: sheet.change,
    make,
    others,
    free,
    isBusy: item?.state === "sending",
    refused: item?.why ?? null,
    /** The post may be there already. */
    isUnheard: item?.state === "unheard",
    mayStartOver: opened.isBack && sheet.mayStartOver(),
    /** Something is begun, and this device can't keep it. */
    isLoose: !isKept && begunIn({ drafts, ideas, line }).length > 0,
    /** All that isn't on the screen. */
    beside: drafts.filter((one) => one.draft.id !== id),
    mayStartAnother: item !== undefined,
    startAnother: sheet.another,
    startOver: () => {
      const gone = sheet.startOver();
      if (!gone) return;
      const undo = () => {
        sheet.back(gone);
        sheet.take(gone.draft.id);
      };
      say({ text: thrownSays(gone), undo });
    },
    /** A button of a row. */
    press: (one: DraftItem, button: RowButton) => {
      const { postId, gone, isSent } = sheet.press(one.draft.id, button);
      if (gone) {
        const text =
          button === "hide" ? "Hidden. The post is there." : thrownSays(gone);
        say({ text, undo: () => sheet.back(gone) });
      }
      if (postId !== null) goTo(hrefOf("post", postId));
      if (isSent) void make();
    },
  };
}

export type DraftDesk = ReturnType<typeof useDraft>;

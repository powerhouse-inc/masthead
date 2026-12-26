/**
 * The draft on the screen "New post", and what its buttons do with it and with
 * the ones beside it. No button takes words away but those that say so.
 */
import { freshAttempt, oursIn } from "./create-once.js";
import type { NewDraft, Opened } from "./new-draft.js";
import type { Answer, CreatedPost, Snapshot } from "./newsroom.js";
import { newNonce } from "./once.js";
import { roomOf } from "./room.js";
import type { Outbox } from "./outbox.js";
import {
  changeDraft,
  draftFor,
  dropDraft,
  itemOf,
  putDraft,
  type DraftItem,
  type TrayStore,
} from "./tray.js";
import { hasAllOfIt, type RowButton } from "./tray-words.js";

export interface Pressed {
  /** The post to open. */
  postId: string | null;
  /** What isn't in the tray any more, for an Undo. */
  gone: DraftItem | null;
  /** What is on the screen now is to be sent. */
  isSent: boolean;
}

export interface Sheet {
  get: () => Opened;
  subscribe: (onChange: () => void) => () => void;
  change: (to: Partial<NewDraft> | ((draft: NewDraft) => NewDraft)) => void;
  /** Null if it is on its way already, or a post. */
  send: () => Promise<Answer<CreatedPost> | null>;
  /** Not while the one on the screen is as good as fresh. */
  mayStartAnother: () => boolean;
  /** Begins a fresh one. What was on the screen stays in the tray. */
  another: () => void;
  /** The same, once what was on the screen is a post. */
  fresh: () => void;
  /** A button of a row beside the one on the screen. */
  press: (id: string, button: RowButton) => Pressed;
  /** Only for what is surely no post yet. */
  mayStartOver: () => boolean;
  startOver: () => DraftItem | null;
  /** Puts something back that was thrown away. */
  back: (item: DraftItem) => void;
  /** Puts one from the tray on the screen. */
  take: (id: string) => void;
}

export function createSheet({
  latest,
  tray,
  outbox,
  open,
}: {
  latest: () => Snapshot;
  tray: TrayStore;
  outbox: Outbox;
  /** What a screen begins with: something kept, or something fresh. */
  open: (kept: NewDraft | null) => Opened;
}): Sheet {
  let shown = open(draftFor(tray.get()));
  /** The draft that is a post by now, also if it is still on the screen. */
  let madeId: string | null = null;
  const listeners = new Set<() => void>();
  function show(next: Opened) {
    shown = next;
    for (const listener of listeners) listener();
  }
  const item = () => itemOf(tray.get(), shown.draft.id);
  const isKept = () => item() !== undefined;
  const mayStartOver = () => {
    const state = item()?.state;
    return state === "open" || state === "refused";
  };

  function another() {
    // An untouched one is as good as the next.
    if (isKept()) show(open(null));
  }
  function take(id: string) {
    const kept = itemOf(tray.get(), id);
    if (kept) show({ draft: kept.draft, notes: [], isBack: false });
  }
  function drop(id: string): DraftItem | null {
    const gone = itemOf(tray.get(), id) ?? null;
    tray.set((all) => dropDraft(all, id));
    return gone;
  }

  return {
    get: () => shown,
    subscribe(onChange) {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    change(to) {
      const isMade = shown.draft.id === madeId;
      const before = isMade
        ? { ...shown.draft, id: newNonce(), attempt: freshAttempt() }
        : shown.draft;
      const draft =
        typeof to === "function" ? to(before) : { ...before, ...to };
      tray.set((all) => putDraft(all, draft));
      show({ ...shown, draft, notes: [] });
    },
    async send() {
      const { draft } = shown;
      if (item()?.state === "sending" || draft.id === madeId) return null;
      tray.set((all) => putDraft(all, draft));
      const answer = await outbox.sendDraft(draft.id);
      if (answer?.ok) madeId = draft.id;
      return answer;
    },
    mayStartAnother: isKept,
    another,
    fresh: () => show(open(null)),
    press(id, button) {
      const nothing = { postId: null, gone: null, isSent: false };
      const row = itemOf(tray.get(), id);
      if (!row) return nothing;
      switch (button) {
        case "open": {
          const ready = latest();
          if (ready.status !== "ready") return nothing;
          const post = oursIn(ready.posts, row.draft.attempt, ready.me.id);
          const view = { room: roomOf(ready), now: Date.now() + ready.offset };
          if (post && hasAllOfIt(row.draft, post, view)) drop(id);
          return { ...nothing, postId: post?.id ?? null };
        }
        case "retry":
        case "update":
          take(id);
          return { ...nothing, isSent: true };
        case "apart": {
          const draft = { ...row.draft, attempt: freshAttempt() };
          tray.set((all) =>
            changeDraft(all, id, { draft, state: "open", why: null }),
          );
          take(id);
          return nothing;
        }
        case "go-on":
          take(id);
          return nothing;
        case "another":
          another();
          return nothing;
        case "throw":
        case "hide":
          return { ...nothing, gone: drop(id) };
      }
    },
    mayStartOver,
    startOver() {
      if (!mayStartOver()) return null;
      const gone = drop(shown.draft.id);
      show(open(null));
      return gone;
    },
    back: (gone) =>
      tray.set((all) =>
        itemOf(all, gone.draft.id)
          ? all
          : { ...all, drafts: [...all.drafts, gone] },
      ),
    take,
  };
}

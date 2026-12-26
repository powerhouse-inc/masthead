/**
 * What somebody has begun and isn't a post yet: drafts and ideas, each with how
 * far its own try has got. It belongs to no screen, so nothing is lost when one
 * closes, and a new one never writes over what is still on its way.
 */
import { keep, type Store } from "./kept.js";
import { freshAttempt, type Attempt } from "./create-once.js";
import type { NewDraft } from "./new-draft.js";
import { isTray } from "./new-draft-kept.js";

/**
 * - `sending`: on its way.
 * - `refused`: it isn't a post, for sure.
 * - `unheard`: it may be one. It stays so until an answer says that it is.
 */
export type Sent = "sending" | "refused" | "unheard";

export interface DraftItem {
  draft: NewDraft;
  /** `open`: it hasn't been sent as it is now. */
  state: Sent | "open";
  /** What went wrong, in sentences. */
  why: string | null;
}

export interface IdeaItem {
  id: string;
  title: string;
  attempt: Attempt;
  state: Sent;
  why: string | null;
}

export interface Tray {
  drafts: readonly DraftItem[];
  /** In the order in which they were typed. */
  ideas: readonly IdeaItem[];
  /** The idea that is being typed on the page. */
  line: string;
}

export interface TrayStore {
  get: () => Tray;
  set: (change: (tray: Tray) => Tray) => void;
  subscribe: (onChange: () => void) => () => void;
  /** Runs the tasks one after another, however long each of them takes. */
  inTurn: <T>(task: () => Promise<T>) => Promise<T>;
}

const EMPTY: Tray = { drafts: [], ideas: [], line: "" };
const CUT_OFF = "The page was reloaded before the answer came.";
const NOT_SENT = "The page was reloaded before it was sent.";

/** Nothing is on its way any more after a reload, and nobody heard how it ended. */
function cutOff<T extends DraftItem | IdeaItem>(item: T, attempt: Attempt): T {
  if (item.state !== "sending") return item;
  return attempt.tries.length > 0
    ? { ...item, state: "unheard", why: CUT_OFF }
    : { ...item, state: "refused", why: NOT_SENT };
}

/**
 * What is surely no post begins anew, since a copy of the tab has the same
 * origin and may make another post with it.
 */
const attemptOf = ({ state }: DraftItem | IdeaItem, attempt: Attempt) =>
  state === "unheard" ? attempt : freshAttempt();

function read(store: () => Store, key: string): Tray {
  try {
    const value: unknown = JSON.parse(store().getItem(key) ?? "null");
    if (!isTray(value)) return EMPTY;
    return {
      ...value,
      drafts: value.drafts.map((kept) => {
        const item = cutOff(kept, kept.draft.attempt);
        const attempt = attemptOf(item, item.draft.attempt);
        return { ...item, draft: { ...item.draft, attempt } };
      }),
      ideas: value.ideas.map((kept) => {
        const item = cutOff(kept, kept.attempt);
        return { ...item, attempt: attemptOf(item, item.attempt) };
      }),
    };
  } catch {
    return EMPTY;
  }
}

export function createTray(store: () => Store, key: string): TrayStore {
  let tray = read(store, key);
  let last: Promise<unknown> = Promise.resolve();
  const listeners = new Set<() => void>();
  return {
    get: () => tray,
    set(change) {
      const next = change(tray);
      if (next === tray) return;
      tray = next;
      keep(store, key, tray);
      for (const listener of listeners) listener();
    },
    subscribe(onChange) {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    inTurn(task) {
      const run = last.then(task);
      last = run.catch(() => undefined);
      return run;
    },
  };
}

// ── drafts ────────────────────────────────────────────────────────────────

/** What a new screen goes on with: the last one that is surely no post yet. */
export const draftFor = ({ drafts }: Tray): NewDraft | null =>
  drafts.findLast(({ state }) => state === "open" || state === "refused")
    ?.draft ?? null;

export const itemOf = ({ drafts }: Tray, id: string): DraftItem | undefined =>
  drafts.find(({ draft }) => draft.id === id);

/**
 * Keeps the draft as it is now. How far its try has got stays as it is, and what
 * the screen thinks of that doesn't count: only the outbox knows.
 */
export function putDraft(tray: Tray, draft: NewDraft): Tray {
  const item = itemOf(tray, draft.id);
  if (!item) {
    const open: DraftItem = { draft, state: "open", why: null };
    return { ...tray, drafts: [...tray.drafts, open] };
  }
  const state = item.state === "refused" ? "open" : item.state;
  const { attempt } = item.draft;
  return changeDraft(tray, draft.id, {
    draft: { ...draft, attempt },
    state,
    why: null,
  });
}

export const changeDraft = (
  tray: Tray,
  id: string,
  change: Partial<DraftItem>,
): Tray => ({
  ...tray,
  drafts: tray.drafts.map((item) =>
    item.draft.id === id ? { ...item, ...change } : item,
  ),
});

export const dropDraft = (tray: Tray, id: string): Tray => ({
  ...tray,
  drafts: tray.drafts.filter(({ draft }) => draft.id !== id),
});

/** The times that other drafts ask for at this moment. */
export const takenBy = ({ drafts }: Tray, exceptId: string): number[] =>
  drafts.flatMap(({ draft, state }) => {
    const slot = draft.attempt.tries.at(-1)?.slot;
    return state === "sending" && draft.id !== exceptId && slot
      ? [slot.at]
      : [];
  });

// ── ideas ─────────────────────────────────────────────────────────────────

export const changeIdea = (
  tray: Tray,
  id: string,
  change: Partial<IdeaItem>,
): Tray => ({
  ...tray,
  ideas: tray.ideas.map((item) =>
    item.id === id ? { ...item, ...change } : item,
  ),
});

export const dropIdea = (tray: Tray, id: string): Tray => ({
  ...tray,
  ideas: tray.ideas.filter((item) => item.id !== id),
});

/**
 * What somebody has begun and isn't a post yet: drafts and ideas, each with how
 * far its own try has got. It belongs to no screen, so nothing is lost when one
 * closes, and a new one never writes over what is still on its way.
 */
import { keepIn } from "./device.js";
import { freshAttempt, type Attempt } from "./create-once.js";
import type { NewDraft } from "./new-draft.js";
import type { Keeper } from "../views/composer/keeper.js";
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
  /** False if the device can't keep it, so that it goes with the tab. */
  isKept: () => boolean;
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

/** What was kept, for a page that knows nothing of its tries. */
const revived = (kept: Tray): Tray => ({
  ...kept,
  drafts: kept.drafts.map((one) => {
    const item = cutOff(one, one.draft.attempt);
    const attempt = attemptOf(item, item.draft.attempt);
    return { ...item, draft: { ...item.draft, attempt } };
  }),
  ideas: kept.ideas.map((one) => {
    const item = cutOff(one, one.attempt);
    return { ...item, attempt: attemptOf(item, item.attempt) };
  }),
});

function read(text: string | null): Tray {
  try {
    const value: unknown = JSON.parse(text ?? "null");
    return isTray(value) ? revived(value) : EMPTY;
  } catch {
    return EMPTY;
  }
}

/** Somebody has done more than to look at the page. */
const isBegun = ({ draft, state }: DraftItem) =>
  state !== "open" || draft.title.trim() !== "" || draft.brief.trim() !== "";
const hasAny = ({ drafts, ideas, line }: Tray) =>
  drafts.some(isBegun) || ideas.length > 0 || line.trim() !== "";

/** Everything of `left` that this page has never had. */
function joined(tray: Tray, left: Tray, known: ReadonlySet<string>): Tray {
  const drafts = left.drafts.filter(
    (one) => isBegun(one) && !known.has(one.draft.id),
  );
  const ideas = left.ideas.filter(({ id }) => !known.has(id));
  const line = tray.line || (known.has(left.line) ? "" : left.line);
  return {
    drafts: [...drafts, ...tray.drafts],
    ideas: [...ideas, ...tray.ideas],
    line,
  };
}

/**
 * The tab has it at once after a reload. Beside that, the device keeps it as
 * `copy`, since a tab can be closed: what a page that is gone has left there
 * joins this one. See `keeper.ts` and `sign-out.ts`.
 */
export function createTray(
  tab: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  key: string,
  copy?: Pick<ReturnType<Keeper["small"]>, "write" | "left">,
): TrayStore {
  let tray = read(tab.getItem(key));
  let isKept = true;
  let last: Promise<unknown> = Promise.resolve();
  const listeners = new Set<() => void>();
  const known = new Set([
    ...tray.drafts.map(({ draft }) => draft.id),
    ...tray.ideas.map(({ id }) => id),
    tray.line,
  ]);
  function keep() {
    const isInTab = keepIn(tab, key, tray);
    const text = hasAny(tray) ? JSON.stringify(tray) : "";
    isKept = copy ? copy.write(text) : isInTab;
  }
  function set(change: (tray: Tray) => Tray) {
    const next = change(tray);
    if (next === tray) return;
    tray = next;
    keep();
    for (const listener of listeners) listener();
  }
  if (hasAny(tray)) keep();
  void copy?.left().then((all) => {
    for (const { text, forget } of all) {
      set((now) => joined(now, read(text), known));
      if (isKept) forget();
    }
  });
  return {
    get: () => tray,
    set,
    isKept: () => isKept,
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

/** What isn't a post yet, for somebody who is about to sign out. */
export function begunIn(
  tray: Pick<TrayStore, "get" | "isKept">,
): { text: string; isKept: boolean }[] {
  const { drafts, ideas, line } = tray.get();
  const isKept = tray.isKept();
  const names = [
    ...drafts
      .filter(isBegun)
      .map(({ draft }) => draft.title.trim() || "A new post without a title"),
    ...ideas.map(({ title }) => title),
    ...(line.trim() ? [line.trim()] : []),
  ];
  return names.map((name) => ({
    text: `“${name}” isn’t a post yet.${isKept ? "" : " This device can’t keep it, so copy it."}`,
    isKept,
  }));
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

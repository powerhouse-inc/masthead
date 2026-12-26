/**
 * What somebody has begun and isn't a post yet: drafts and ideas, each with how
 * far its own try has got. It belongs to no screen, so nothing is lost when one
 * closes, and a new one never writes over what is still on its way.
 */
import { keepIn } from "./device.js";
import { freshAttempt, type Attempt } from "./create-once.js";
import type { Made } from "./made.js";
import type { NewDraft } from "./new-draft.js";
import { newNonce } from "./once.js";
import {
  draftName,
  ideaName,
  isBegun,
  joined,
  namesIn,
  readTray,
} from "./tray-kept.js";
import type { Keeper } from "../views/composer/keeper.js";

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
  /** The names that it had when a page took it over: see `tray-kept.ts`. */
  was?: readonly string[];
}

export interface IdeaItem {
  id: string;
  title: string;
  attempt: Attempt;
  state: Sent;
  why: string | null;
  /** As in a draft. */
  was?: readonly string[];
}

export interface Tray {
  drafts: readonly DraftItem[];
  /** In the order in which they were typed. */
  ideas: readonly IdeaItem[];
  /** The idea that is being typed on the page. */
  line: string;
  /** Those of the idea that it becomes. None while nothing is typed. */
  lineId?: string;
  lineWas?: readonly string[];
}

export interface TrayStore {
  get: () => Tray;
  set: (change: (tray: Tray) => Tray) => void;
  subscribe: (onChange: () => void) => () => void;
  /** False if the device can't keep it, so that it goes with the tab. */
  isKept: () => boolean;
  /** Takes in what pages that are gone by now have left. */
  look: () => Promise<void>;
  /** This draft or idea is a post now. It goes, and doesn't come back. */
  made: (id: string) => void;
  /** Runs the tasks one after another, however long each of them takes. */
  inTurn: <T>(task: () => Promise<T>) => Promise<T>;
}

const hasAny = ({ drafts, ideas, line }: Tray) =>
  drafts.some(isBegun) || ideas.length > 0 || line.trim() !== "";

/**
 * The tab has it at once after a reload. Beside that, the device keeps it as
 * `copy`, since a tab can be closed: what a page that is gone has left there
 * joins this one. See `keeper.ts` and `sign-out.ts`. `made` tells what has
 * become a post, so that it never comes back with a tab that is restored.
 */
export function createTray(
  tab: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  key: string,
  copy?: Pick<ReturnType<Keeper["small"]>, "write" | "left">,
  made?: Made,
): TrayStore {
  let tray = readTray(tab.getItem(key), made);
  let isKept = true;
  let last: Promise<unknown> = Promise.resolve();
  const listeners = new Set<() => void>();
  const known = new Set(namesIn(tray));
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
  async function look() {
    for (const { text, forget } of (await copy?.left()) ?? []) {
      set((now) => joined(now, readTray(text, made), known));
      if (isKept) forget();
    }
  }
  // Also if all of it is gone, as it has become a post.
  if (hasAny(tray) || tab.getItem(key) !== null) keep();
  void look();
  return {
    get: () => tray,
    set,
    isKept: () => isKept,
    look,
    made(id) {
      const item = itemOf(tray, id);
      const idea = tray.ideas.find((one) => one.id === id);
      made?.add([
        ...(item ? [...(item.was ?? []), draftName(item.draft)] : []),
        ...(idea ? [...(idea.was ?? []), ideaName(idea)] : []),
      ]);
      set((all) => dropIdea(dropDraft(all, id), id));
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

/** What isn't a post yet, by its words. */
export const begunIn = ({ drafts, ideas, line }: Tray): string[] => [
  ...drafts
    .filter(isBegun)
    .map(({ draft }) => draft.title.trim() || "A new post without a title"),
  ...ideas.map(({ title }) => title),
  ...(line.trim() ? [line.trim()] : []),
];

/** The same for somebody who is about to sign out. */
export function openIn(
  tray: Pick<TrayStore, "get" | "isKept">,
): { text: string; isKept: boolean }[] {
  const isKept = tray.isKept();
  return begunIn(tray.get()).map((name) => ({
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

export const typeLine = (tray: Tray, line: string): Tray => ({
  ...tray,
  line,
  lineId: line === "" ? undefined : (tray.lineId ?? newNonce()),
  lineWas: line === "" ? undefined : tray.lineWas,
});

/** Makes an idea of the line. It is empty at once, for the next one. */
export function takeLine(tray: Tray): [Tray, IdeaItem | null] {
  const { line, lineId: id = newNonce(), lineWas: was } = tray;
  const title = line.trim();
  if (title === "") return [tray, null];
  const attempt = freshAttempt();
  const idea = {
    id,
    title,
    attempt,
    state: "sending",
    why: null,
    was,
  } as const;
  return [{ ...typeLine(tray, ""), ideas: [...tray.ideas, idea] }, idea];
}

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

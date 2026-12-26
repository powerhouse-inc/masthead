/**
 * What a tab or the device has kept of a tray, and how it joins the one that is
 * here. Nothing in it is dropped for another. Only what is here already, or has
 * become a post, isn't taken twice.
 */
import { freshAttempt, type Attempt } from "./create-once.js";
import { digestOf, type Made } from "./made.js";
import type { NewDraft } from "./new-draft.js";
import { isTray } from "./new-draft-kept.js";
import { newNonce } from "./once.js";
import type { DraftItem, IdeaItem, Tray } from "./tray.js";

export const EMPTY: Tray = { drafts: [], ideas: [], line: "" };
const CUT_OFF = "The page was reloaded before the answer came.";
const NOT_SENT = "The page was reloaded before it was sent.";
const HALF = "You were still typing it when its page was closed.";

// ── names ─────────────────────────────────────────────────────────────────

/** An id, and the words that it stood for at that moment. */
export const draftName = ({ id, title, brief, places, when }: NewDraft) =>
  `${id} ${digestOf([title, brief, places, when])}`;
export const ideaName = ({ id, title }: Pick<IdeaItem, "id" | "title">) =>
  `${id} ${digestOf([title])}`;
/** The same as that of the idea that is made of it. */
const lineName = ({ line, lineId = "line" }: Tray) =>
  ideaName({ id: lineId, title: line.trim() });

const wordsOf = (name: string) => name.split(" ")[1];

/** All that is in it. */
export const namesIn = (tray: Tray): string[] => [
  ...tray.drafts.map(({ draft }) => draftName(draft)),
  ...tray.ideas.map(ideaName),
  ...(tray.line.trim() === "" ? [] : [lineName(tray)]),
];

// ── what was kept ─────────────────────────────────────────────────────────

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

const withName = (was: readonly string[] = [], name: string) => [
  ...new Set([...was, name]),
];

/** For a page that knows nothing of its tries, without what is a post by now. */
function revived(kept: Tray, made: Made | undefined): Tray {
  /** Also under an earlier id, as long as the words are the same. */
  const isMade = (name: string, was: readonly string[] = []) => {
    const words = wordsOf(name);
    const same = was.filter((other) => wordsOf(other) === words);
    return [name, ...same].some((one) => made?.has(one));
  };
  const line = isMade(lineName(kept), kept.lineWas)
    ? { line: "", lineId: undefined, lineWas: undefined }
    : kept.line.trim() === ""
      ? {}
      : { lineWas: withName(kept.lineWas, lineName(kept)) };
  return {
    ...kept,
    ...line,
    drafts: kept.drafts
      .filter(({ draft, was }) => !isMade(draftName(draft), was))
      .map((one) => {
        const item = cutOff(one, one.draft.attempt);
        const attempt = attemptOf(item, item.draft.attempt);
        const was = withName(one.was, draftName(one.draft));
        return { ...item, was, draft: { ...item.draft, attempt } };
      }),
    ideas: kept.ideas
      .filter((idea) => !isMade(ideaName(idea), idea.was))
      .map((one) => {
        const item = cutOff(one, one.attempt);
        const was = withName(one.was, ideaName(one));
        return { ...item, was, attempt: attemptOf(item, item.attempt) };
      }),
  };
}

export function readTray(text: string | null, made?: Made): Tray {
  try {
    const value: unknown = JSON.parse(text ?? "null");
    return isTray(value) ? revived(value, made) : EMPTY;
  } catch {
    return EMPTY;
  }
}

/** Somebody has done more than to look at the page. */
export const isBegun = ({ draft, state }: DraftItem) =>
  state !== "open" || draft.title.trim() !== "" || draft.brief.trim() !== "";

// ── joining ───────────────────────────────────────────────────────────────

/** Copies of one tab have the same ids, though each has gone on by itself. */
const freeId = (id: string, taken: ReadonlySet<string>) =>
  taken.has(id) ? newNonce() : id;

/**
 * Everything of `left` that this page has never had. `known` has the names of
 * all that it had, also of what was thrown away, and gets the new ones.
 */
export function joined(tray: Tray, left: Tray, known: Set<string>): Tray {
  const here = new Set([...known, ...namesIn(tray)]);
  const taken = new Set([...here].map((name) => name.split(" ")[0]));
  const isNew = (name: string) => {
    if (here.has(name)) return false;
    known.add(name);
    here.add(name);
    return true;
  };
  const drafts = left.drafts.flatMap((one): DraftItem[] => {
    if (!isBegun(one) || !isNew(draftName(one.draft))) return [];
    const id = freeId(one.draft.id, taken);
    taken.add(id);
    return [{ ...one, draft: { ...one.draft, id } }];
  });
  const ideas = left.ideas.flatMap((one): IdeaItem[] => {
    if (!isNew(ideaName(one))) return [];
    const id = freeId(one.id, taken);
    taken.add(id);
    return [{ ...one, id }];
  });
  let { line, lineId, lineWas } = tray;
  if (left.line.trim() !== "" && isNew(lineName(left))) {
    const id = freeId(left.lineId ?? newNonce(), taken);
    const { lineWas: was } = left;
    if (line === "") [line, lineId, lineWas] = [left.line, id, was];
    else {
      const attempt = freshAttempt();
      const half = { attempt, state: "refused", why: HALF, was } as const;
      ideas.push({ id, title: left.line.trim(), ...half });
    }
  }
  const isSame = drafts.length + ideas.length === 0 && line === tray.line;
  if (isSame) return tray;
  return {
    drafts: [...drafts, ...tray.drafts],
    ideas: [...ideas, ...tray.ideas],
    ...{ line, lineId, lineWas },
  };
}

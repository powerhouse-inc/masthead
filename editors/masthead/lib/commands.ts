/** What the palette finds, and the shortcuts. */
import type { PostDoc, PostState } from "./newsroom.js";
import { hrefOfBoard, PLAIN_VIEW } from "./board-view.js";
import { hrefOf, type View } from "./place.js";
import type { Room } from "./room.js";
import { missedSlotOf, slotOf, titleOf } from "./standing.js";
import { capital } from "./time.js";

export interface Command {
  key: string;
  label: string;
  /** A time, a role or the like, at the end of the line. */
  hint?: string;
  shortcut?: string;
  /** For a post: how far it is. */
  status?: PostState["status"] | "MISSED";
  /** Where it leads, or what it does. */
  href?: string;
  run?: () => void;
  /** What it puts into the palette's line, to go on from there. */
  fill?: string;
  /** Found by its name only, not listed from the start. */
  isExtra?: boolean;
}

interface Screen {
  view: View;
  label: string;
  /** Also the letter to press. */
  shortcut?: string;
}

const SCREENS: Screen[] = [
  { view: "new", label: "New post", shortcut: "N" },
  { view: "desk", label: "Open the desk", shortcut: "D" },
  { view: "calendar", label: "Open the calendar", shortcut: "C" },
  { view: "board", label: "Open the board", shortcut: "B" },
  { view: "integrations", label: "Open integrations", shortcut: "I" },
  { view: "settings", label: "Open settings" },
];

/** What is still to come first, by time, then what has no time, then the past. */
function order(at: number | null, now: number): number {
  if (at === null) return 1e15;
  return at > now ? at : 3e15 - at;
}

export function commandsFor(
  posts: readonly PostDoc[],
  room: Room,
  now: number,
): Command[] {
  const screens = SCREENS.map(({ view, label, shortcut }) => ({
    key: view,
    label,
    shortcut,
    href: hrefOf(view),
  }));
  const found = posts
    .filter(({ state }) => state.status !== "ARCHIVED")
    .map((post) => ({ post, at: slotOf(post.state) }))
    .sort((one, other) => order(one.at, now) - order(other.at, now))
    .map(({ post, at }): Command => {
      const isMissed = missedSlotOf(post.state, room.rules) !== null;
      return {
        key: `post ${post.id}`,
        label: titleOf(post),
        hint: at === null ? "No slot" : capital(room.times.when(at, now)),
        status: isMissed ? "MISSED" : post.state.status,
        href: hrefOf("post", post.id),
      };
    });
  return [...screens, ...found];
}

/** Letters that are no other letter with an accent, as people write them who don't have them. */
const LETTERS: Partial<Record<string, string>> = {
  ß: "ss",
  æ: "ae",
  œ: "oe",
  ø: "o",
  đ: "d",
  ð: "d",
  þ: "th",
  ł: "l",
  ħ: "h",
  ı: "i",
};
/** What some write instead of leaving the accent out. */
const SPELLED: Partial<Record<string, string>> = {
  ä: "ae",
  ö: "oe",
  ü: "ue",
  ø: "oe",
  å: "aa",
};

/** Small letters without accents. */
const plain = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{ASCII}]/gu, (letter) => LETTERS[letter] ?? letter);
const spelled = (text: string) =>
  plain(
    text
      .toLowerCase()
      .normalize("NFC")
      .replace(/[äöüøå]/g, (letter) => SPELLED[letter] ?? letter),
  );

/** The words that somebody looks for. None for signs alone. */
export const wordsIn = (query: string): string[] =>
  plain(query)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** The rank of what fits only if a wrong letter is forgiven. */
export const TYPO = 3;

/** How well a label fits, 0 best. Null if it doesn't. */
export function fit(label: string, words: string[]): number | null {
  const [text, other] = [plain(label), spelled(label)];
  const rank = fitText(text, words);
  if (rank === 0 || other === text) return rank;
  const second = fitText(other, words);
  if (rank === null || second === null) return rank ?? second;
  return Math.min(rank, second);
}

function fitText(text: string, words: string[]): number | null {
  if (text.startsWith(words.join(" "))) return 0;
  const parts = text.split(/[^\p{L}\p{N}]+/u);
  if (words.every((word) => parts.some((part) => part.startsWith(word)))) {
    return 1;
  }
  if (words.every((word) => text.includes(word))) return 2;
  // A word with a letter left out or swapped in, or two in the wrong order.
  const isClose = (word: string) =>
    word.length > 3 && parts.some((part) => isTypo(word, part));
  return words.every(isClose) ? TYPO : null;
}

/** Whether `typed` is `word`, or its start, but for one letter. */
function isTypo(typed: string, word: string): boolean {
  if (Math.abs(typed.length - word.length) > 1) return false;
  let start = 0;
  while (start < typed.length && typed[start] === word[start]) start++;
  const [a, b] = [typed.slice(start), word.slice(start)];
  const isSwapped =
    a.length > 1 && b.startsWith(a[1] + a[0]) && a.slice(2) === b.slice(2);
  return (
    isSwapped ||
    a.slice(1) === b ||
    a === b.slice(1) ||
    a.slice(1) === b.slice(1)
  );
}

const FIRST = 14;
const MOST = 12;

export function findCommands(
  commands: readonly Command[],
  query: string,
): Command[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return commands.filter(({ isExtra }) => !isExtra).slice(0, FIRST);
  }
  const found = commands
    .flatMap((command) => {
      const rank = fit(command.label, words);
      return rank === null ? [] : [{ command, rank }];
    })
    .sort((one, other) => one.rank - other.rank)
    .map(({ command }) => command);
  if (found.length <= MOST) return found;
  // Never without a word about the rest. The Board has room for all of them.
  const href = hrefOfBoard({ ...PLAIN_VIEW, find: query.trim() });
  const rest = { key: "rest", label: "See all of them on the board", href };
  return [...found.slice(0, MOST - 1), rest];
}

/**
 * Whether somebody searches, and not only for one of the commands or for what
 * is planned: then the posts of long ago are wanted, too.
 */
export const isSearch = (query: string): boolean =>
  ideaIn(query)?.isMeant === false;

/** What starts a line in the palette that is meant as an idea. */
export const IDEA = "idea: ";
/** Shorter, it is still the start of a search. */
const SHORTEST = 3;

/** The idea in what somebody has typed, and whether they said that it is one. */
export function ideaIn(
  query: string,
): { title: string; isMeant: boolean } | null {
  const meant = /^\s*idea(?::|\s)\s*(.*)$/i.exec(query)?.at(1);
  const title = (meant ?? query).trim();
  if (meant !== undefined)
    return title === "" ? null : { title, isMeant: true };
  return title.length < SHORTEST ? null : { title, isMeant: false };
}

type Pressed = Pick<
  KeyboardEvent,
  "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey"
> & { code?: string; getModifierState?: (name: string) => boolean };

/** It writes other signs, and Linux tells it as neither Ctrl nor Alt. */
export const hasAltGr = (pressed: Pick<Pressed, "getModifierState">) =>
  pressed.getModifierState?.("AltGraph") ?? false;

/** The letter, or on a keyboard without Latin ones the letter of its place. */
export function letterOf({
  key,
  code = "",
}: Pick<Pressed, "key" | "code">): string {
  const letter = key.toLowerCase();
  const isOther = /^\p{L}$/u.test(letter) && !/^[a-z]$/.test(letter);
  return (isOther && /^Key([A-Z])$/.exec(code)?.at(1)?.toLowerCase()) || letter;
}

/** 1 to 9, also where numbers need Shift. */
export function digitOf(
  pressed: Pick<Pressed, "key" | "code" | "shiftKey" | "getModifierState">,
): number | null {
  if (hasAltGr(pressed)) return null;
  const { key, code = "", shiftKey } = pressed;
  const typed = /^[1-9]$/.exec(key)?.at(0);
  const placed = shiftKey ? undefined : /^Digit([1-9])$/.exec(code)?.at(1);
  return Number(typed ?? placed) || null;
}

/** What the keys mean, or null if they aren't the app's. */
export function shortcutOf(
  pressed: Pressed,
  isTyping: boolean,
  /** Whether single letters count at all. */
  hasLetters = true,
): View | "palette" | "undo" | null {
  if (hasAltGr(pressed)) return null;
  const { ctrlKey, metaKey, altKey, shiftKey } = pressed;
  const letter = letterOf(pressed);
  if (altKey) return null;
  if (ctrlKey || metaKey) {
    if (letter === "k") return "palette";
    return letter === "z" && !shiftKey && !isTyping ? "undo" : null;
  }
  if (isTyping || !hasLetters) return null;
  const screen = SCREENS.find(
    ({ shortcut }) => shortcut?.toLowerCase() === letter,
  );
  return screen?.view ?? null;
}

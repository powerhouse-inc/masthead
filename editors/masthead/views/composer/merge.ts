/**
 * Puts together what two people made of the same text. Whatever fits is joined:
 * changes to different paragraphs, and new ones. Where both changed the same
 * words, nobody but a person can decide, so both versions come back.
 *
 * The rule that everything here serves: each word that somebody typed is in the
 * result, or in one of its clashes.
 */

/**
 * How much of a text can be joined: a `line` is one thing, of a `short` text
 * its paragraphs, and in a `long` one also new paragraphs in the same place.
 */
export type Joins = "line" | "short" | "long";

/** A place that both have changed, each in their own way. */
export interface Clash {
  /** Where my version stands in the joined text. */
  from: number;
  to: number;
  /** Empty if I took it out. */
  mine: string;
  /** Empty if they took it out. */
  theirs: string;
}

export interface Merged {
  /** My text, with everything of theirs that fits. In a clash it has mine. */
  text: string;
  /**
   * What the clashes that are left started from, and otherwise their text. It
   * is the one to compare with next time.
   */
  base: string;
  theirs: string;
  joins: Joins;
  clashes: Clash[];
  /** Where a place in my text is now, for the cursor. */
  moved: (offset: number) => number;
}

export type Choice = "mine" | "theirs" | "both";
type Decide = (clash: number) => Choice | undefined;

interface Paragraph {
  text: string;
  /** The empty lines after it, as they were typed. */
  gap: string;
}

const GAP = /\n(?:[^\S\n]*\n)+/g;

function paragraphsIn(text: string): Paragraph[] {
  if (text === "") return [];
  const found: Paragraph[] = [];
  let from = 0;
  for (const { index, 0: gap } of text.matchAll(GAP)) {
    found.push({ text: text.slice(from, index), gap });
    from = index + gap.length;
  }
  // Empty lines at the end belong to what stands before them.
  if (from < text.length) found.push({ text: text.slice(from), gap: "" });
  return found;
}

/** One change: these paragraphs of the base became those. */
interface Edit {
  from: number;
  to: number;
  now: Paragraph[];
}

/** More pairs than this aren't worth the time. Then all between is changed. */
const MOST_PAIRS = 1_000_000;

function editsBetween(base: Paragraph[], next: Paragraph[]) {
  /** For each paragraph of the base, where it is now, or -1. */
  const kept = new Int32Array(base.length).fill(-1);
  const isSame = (a: number, b: number) => base[a].text === next[b].text;
  let start = 0;
  while (start < base.length && start < next.length && isSame(start, start)) {
    kept[start] = start++;
  }
  let [a, b] = [base.length, next.length];
  while (a > start && b > start && isSame(a - 1, b - 1)) kept[--a] = --b;

  const width = b - start + 1;
  if ((a - start) * (b - start) <= MOST_PAIRS) {
    // The longest common sequence, by the length that remains from each pair.
    const left = new Uint32Array((a - start + 1) * width);
    const at = (i: number, j: number) => (i - start) * width + (j - start);
    for (let i = a - 1; i >= start; i--) {
      for (let j = b - 1; j >= start; j--) {
        left[at(i, j)] = isSame(i, j)
          ? left[at(i + 1, j + 1)] + 1
          : Math.max(left[at(i + 1, j)], left[at(i, j + 1)]);
      }
    }
    for (let i = start, j = start; i < a && j < b;) {
      if (isSame(i, j)) kept[i++] = j++;
      else if (left[at(i + 1, j)] >= left[at(i, j + 1)]) i++;
      else j++;
    }
  }

  const edits: Edit[] = [];
  let [from, first] = [0, 0];
  for (let i = 0; i <= base.length; i++) {
    const place = i < base.length ? kept[i] : next.length;
    if (place < 0) continue;
    const now = next.slice(first, place);
    if (now.length === i - from) {
      // As many as before: each took the place of one.
      now.forEach((one, k) =>
        edits.push({ from: from + k, to: from + k + 1, now: [one] }),
      );
    } else edits.push({ from, to: i, now });
    [from, first] = [i + 1, place + 1];
  }
  return { edits, kept };
}

type Side = "mine" | "theirs";
interface Group {
  from: number;
  to: number;
  mine: Edit[];
  theirs: Edit[];
}

/** Changes that touch the same paragraphs, or add some in the same place. */
function groupsOf(mine: Edit[], theirs: Edit[]): Group[] {
  const all = [
    ...mine.map((edit) => ({ side: "mine" as Side, edit })),
    ...theirs.map((edit) => ({ side: "theirs" as Side, edit })),
  ].sort((one, other) => {
    const [a, b] = [one.edit, other.edit];
    return a.from - b.from || a.to - b.to;
  });
  const groups: Group[] = [];
  for (const { side, edit } of all) {
    const last = groups.at(-1);
    const isNew = edit.from === edit.to;
    const touches =
      last &&
      (edit.from < last.to ||
        (isNew && last.from === last.to && last.from === edit.from));
    if (touches) {
      last.to = Math.max(last.to, edit.to);
      last[side].push(edit);
    } else {
      const { from, to } = edit;
      groups.push({ from, to, mine: [], theirs: [], [side]: [edit] });
    }
  }
  return groups;
}

/** What the paragraphs of a group are after the changes of one person. */
function after(base: Paragraph[], { from, to }: Group, edits: Edit[]) {
  const now: Paragraph[] = [];
  let at = from;
  for (const edit of edits) {
    now.push(...base.slice(at, edit.from), ...edit.now);
    at = edit.to;
  }
  return [...now, ...base.slice(at, to)];
}

const EMPTY_LINE = "\n\n";
const wordsOf = (some: readonly Paragraph[]) =>
  some
    .map(({ text, gap }, index) =>
      index < some.length - 1 ? text + (gap || EMPTY_LINE) : text,
    )
    .join("");
const isBlank = (some: readonly Paragraph[]) =>
  some.every(({ text }) => text.trim() === "");

/** Collects paragraphs, and says where each of them begins. */
function writer() {
  let text = "";
  let gap: string | null = null;
  return {
    /** Ends in where it starts. */
    add(some: readonly Paragraph[]): number {
      if (gap !== null && some.length > 0) text += gap || EMPTY_LINE;
      const start = text.length;
      if (some.length === 0) return start + (gap ?? "").length;
      text += wordsOf(some);
      gap = some.at(-1)?.gap ?? "";
      return start;
    },
    length: () => text.length,
    /** Leaves it with empty lines at the end. */
    open(lines: string) {
      if (gap === "") gap = lines;
    },
    end: () => text + (gap ?? ""),
  };
}

const still = (text: string) => (offset: number) =>
  Math.min(offset, text.length);

function mergeLine(
  base: string,
  mine: string,
  theirs: string,
  decide: Decide,
): Merged {
  const shared = { theirs, joins: "line" as const };
  const choice = decide(0);
  if (choice === undefined) {
    const clash = { from: 0, to: mine.length, mine, theirs };
    const moved = still(mine);
    return { ...shared, text: mine, base, clashes: [clash], moved };
  }
  const text = choice === "theirs" ? theirs : mine;
  return { ...shared, text, base: theirs, clashes: [], moved: still(text) };
}

function mergeWith(
  base: string,
  mine: string,
  theirs: string,
  joins: Joins,
  decide: Decide,
): Merged {
  const plain = { theirs, joins, clashes: [], moved: still(mine) };
  if (theirs === base || mine === theirs) {
    return { ...plain, text: mine, base: theirs };
  }
  if (mine === base) {
    // Only for the cursor: its paragraph may have moved.
    const { moved } =
      joins === "line"
        ? { moved: still(theirs) }
        : join(base, mine, theirs, joins, decide);
    return { ...plain, text: theirs, base: theirs, moved };
  }
  return joins === "line"
    ? mergeLine(base, mine, theirs, decide)
    : join(base, mine, theirs, joins, decide);
}

function join(
  base: string,
  mine: string,
  theirs: string,
  joins: Joins,
  decide: Decide,
): Merged {
  const was = paragraphsIn(base);
  const [my, their] = [paragraphsIn(mine), paragraphsIn(theirs)];
  const [myWay, theirWay] = [editsBetween(was, my), editsBetween(was, their)];
  const starts: number[] = [];
  my.reduce((sum, { text, gap }) => {
    starts.push(sum);
    return sum + text.length + gap.length;
  }, 0);

  const [text, next] = [writer(), writer()];
  const clashes: Clash[] = [];
  /** Where paragraphs of mine began, and where that is now. */
  const anchors: { old: number; now: number }[] = [];
  let mineAt = 0;
  let found = 0;
  const anchor = (count: number, now: number, moves: boolean) => {
    for (let index = mineAt; index < mineAt + count; index++) {
      const shift = moves ? starts[index] - starts[mineAt] : 0;
      anchors.push({ old: starts[index], now: now + shift });
    }
    mineAt += count;
  };

  function keep(index: number) {
    const [one, other] = [my[myWay.kept[index]], their[theirWay.kept[index]]];
    const gap = one.gap === was[index].gap ? other.gap : one.gap;
    const now = text.add([{ text: one.text, gap }]);
    anchor(1, now, true);
    next.add([other]);
  }

  function put(group: Group) {
    const [now, theirNow] = [
      after(was, group, group.mine),
      after(was, group, group.theirs),
    ];
    const [words, theirWords] = [wordsOf(now), wordsOf(theirNow)];
    if (group.theirs.length === 0 || words === theirWords) {
      anchor(now.length, text.add(now), true);
      return void next.add(theirNow);
    }
    if (group.mine.length === 0) {
      anchor(now.length, text.add(theirNow), false);
      return void next.add(theirNow);
    }
    const bothNew = group.from === group.to;
    const choice =
      bothNew && (joins === "long" || isBlank(now) || isBlank(theirNow))
        ? "both"
        : decide(found++);
    if (choice === "both" || choice === "theirs") text.add(theirNow);
    if (choice === "theirs") {
      anchor(now.length, text.length() - theirWords.length, false);
    } else {
      const from = text.add(now);
      anchor(now.length, from, true);
      if (choice === undefined) {
        const to = from + words.length;
        clashes.push({ from, to, mine: words, theirs: theirWords });
      }
    }
    next.add(choice === undefined ? was.slice(group.from, group.to) : theirNow);
  }

  let at = 0;
  for (const group of groupsOf(myWay.edits, theirWay.edits)) {
    while (at < group.from) keep(at++);
    put(group);
    at = group.to;
  }
  while (at < was.length) keep(at++);

  // I am about to start a paragraph at the end, and theirs may have come there.
  const ending = my.at(-1)?.gap ?? "";
  if (ending !== "" && ending !== was.at(-1)?.gap) text.open(ending);
  const joined = text.end();
  if (ending !== "") {
    anchors.push({ old: mine.length, now: joined.length });
  }
  return {
    text: joined,
    base: clashes.length === 0 ? theirs : next.end(),
    theirs,
    joins,
    clashes,
    moved(offset) {
      const last = anchors.findLast(({ old }) => old <= offset);
      if (!last) return Math.min(offset, joined.length);
      const now = last.now + (offset - last.old);
      return Math.min(now, joined.length);
    },
  };
}

/** `base` is the text that both started from. */
export const merge = (
  base: string,
  mine: string,
  theirs: string,
  joins: Joins,
): Merged => mergeWith(base, mine, theirs, joins, () => undefined);

/** Where a place in a text is after somebody has made another one of it. */
export const movedBetween = (from: string, to: string) => {
  const { moved } = join(from, from, to, "long", () => undefined);
  return (offset: number) => Math.min(moved(offset), to.length);
};

/** Decides one of the clashes. The others stay. */
export function settle(merged: Merged, clash: number, choice: Choice): Merged {
  const { base, text, theirs, joins } = merged;
  return mergeWith(base, text, theirs, joins, (index) =>
    index === clash ? choice : undefined,
  );
}

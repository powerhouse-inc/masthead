/** Which of the things that were said are still on the screen. */

export interface Toast {
  text: string;
  /** Takes it back. Leave it out where that isn't possible. */
  undo?: () => void;
  /** Where to go on from here. */
  link?: { label: string; href: string };
  /** Something wasn't done, and the text says why. It stays until closed. */
  isRefusal?: boolean;
}
export interface Shown extends Toast {
  id: number;
}

/** More of them would hide the page. */
export const MOST = 3;

const hasButton = ({ undo, link, isRefusal }: Toast) =>
  undo !== undefined || link !== undefined || isRefusal === true;

/** Without the oldest one, a refusal only if there are no others. */
function lessOne(all: readonly Shown[]): Shown[] {
  const others = all.filter(({ isRefusal }) => !isRefusal);
  const ids = (others.length > 0 ? others : all).map(({ id }) => id);
  const oldest = Math.min(...ids);
  return all.filter(({ id }) => id !== oldest);
}

/**
 * What only says something gives way to the next. What one can press stays
 * beside it, so that each thing keeps its own Undo. A refusal goes only for
 * another one.
 */
export function withToast(
  shown: readonly Shown[],
  toast: Toast,
  id: number,
): Shown[] {
  const all = [...shown.filter(hasButton), { ...toast, id }];
  return all.length > MOST ? lessOne(all) : all;
}

export interface Said {
  shown: readonly Shown[];
  /** Said, and not on the screen yet. */
  waiting: readonly Shown[];
}

/** What has come in above the others goes, if it would have before. */
function tidy(shown: readonly Shown[]): readonly Shown[] {
  const latest = Math.max(...shown.map(({ id }) => id));
  let all = shown.filter((toast) => hasButton(toast) || toast.id === latest);
  while (all.length > MOST) all = lessOne(all);
  return all.length === shown.length ? shown : all;
}

/**
 * Puts what waits on the screen. While the others are held it comes in above
 * them, and nothing goes: they stand on the bottom, so none of them moves. Once
 * they are free it takes its turn, and what one can press waits for room as long
 * as only refusals are there.
 */
export function arrive(said: Said, isHeld: boolean): Said {
  const { waiting } = said;
  if (isHeld) {
    if (waiting.length === 0) return said;
    return { shown: [...waiting.toReversed(), ...said.shown], waiting: [] };
  }
  let all = tidy(said.shown);
  const left: Shown[] = [];
  for (const toast of waiting) {
    const next = withToast(all, toast, toast.id);
    if (next.some(({ id }) => id === toast.id)) all = next;
    else if (hasButton(toast)) left.push(toast);
  }
  const isSame = all === said.shown && left.length === waiting.length;
  return isSame ? said : { shown: all, waiting: left };
}

/**
 * What is left once another post is open. A sentence about the last one would
 * seem to be about this one, so only what one can still press stays.
 */
export function onNextPost(said: Said): Said {
  const shown = said.shown.filter(hasButton);
  const waiting = said.waiting.filter(hasButton);
  const isSame =
    shown.length === said.shown.length &&
    waiting.length === said.waiting.length;
  return isSame ? said : { shown, waiting };
}

/** What Ctrl+Z takes back: the last thing first. */
export const lastUndo = (shown: readonly Shown[]): Shown | null =>
  shown
    .filter(({ undo }) => undo !== undefined)
    .toSorted((one, other) => one.id - other.id)
    .at(-1) ?? null;

/** Whose Undo the focus goes to once this one is gone: the next one down, or else the nearest above. */
export function nextUndo(shown: readonly Shown[], id: number): number | null {
  const at = shown.findIndex((toast) => toast.id === id);
  const has = (toast: Shown) => toast.undo !== undefined;
  const next =
    shown.slice(at + 1).find(has) ?? shown.slice(0, at).findLast(has);
  return next?.id ?? null;
}

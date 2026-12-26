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
  if (all.length > MOST) {
    const other = all.findIndex(({ isRefusal }) => !isRefusal);
    all.splice(Math.max(other, 0), 1);
  }
  return all;
}

export interface Said {
  shown: readonly Shown[];
  /** Said, and not on the screen yet. */
  waiting: readonly Shown[];
}

/**
 * Puts what waits on the screen. What one can press goes on waiting while only
 * refusals are there.
 */
export function letIn({ shown, waiting }: Said): Said {
  let all = shown;
  const left: Shown[] = [];
  for (const toast of waiting) {
    const next = withToast(all, toast, toast.id);
    if (next.some(({ id }) => id === toast.id)) all = next;
    else if (hasButton(toast)) left.push(toast);
  }
  return { shown: all, waiting: left };
}

/** What Ctrl+Z takes back: the last thing first. */
export const lastUndo = (shown: readonly Shown[]): Shown | null =>
  shown.findLast(({ undo }) => undo !== undefined) ?? null;

/** Whose Undo the focus goes to once this one is gone: the next one down, or else the nearest above. */
export function nextUndo(shown: readonly Shown[], id: number): number | null {
  const at = shown.findIndex((toast) => toast.id === id);
  const has = (toast: Shown) => toast.undo !== undefined;
  const next =
    shown.slice(at + 1).find(has) ?? shown.slice(0, at).findLast(has);
  return next?.id ?? null;
}

/** Whether it is another person who is there now. Nobody is no other person. */
export const isAnother = (before: string | null, now: string | null) =>
  before !== null && now !== null && before !== now;

/**
 * The latest of those that wait and only say something, if it is newer than
 * `spokenId`. A screen reader shouldn't have to wait for it.
 */
export const unspoken = (
  waiting: readonly Shown[],
  spokenId: number,
): Shown | null =>
  waiting.findLast((toast) => !hasButton(toast) && toast.id > spokenId) ?? null;

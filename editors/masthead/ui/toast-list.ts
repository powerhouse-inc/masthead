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
 * beside it, so that each thing keeps its own Undo.
 */
export const withToast = (
  shown: readonly Shown[],
  toast: Toast,
  id: number,
): Shown[] => [...shown.filter(hasButton), { ...toast, id }].slice(-MOST);

/** What Ctrl+Z takes back: the last thing first. */
export const lastUndo = (shown: readonly Shown[]): Shown | null =>
  shown.findLast(({ undo }) => undo !== undefined) ?? null;

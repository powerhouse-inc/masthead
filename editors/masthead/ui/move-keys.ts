/** What a key means while something is being moved. */
import type { Arrow } from "../lib/moving.js";

const ARROWS: Partial<Record<string, Arrow>> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
};

/** Where the keyboard is: in a text, on a button or a link, or elsewhere. */
export type KeyboardAt = "field" | "pressable" | "elsewhere";

const FIELDS = "input, textarea, select, [contenteditable]";

export function keyboardAt(target: EventTarget | null): KeyboardAt {
  if (!(target instanceof Element)) return "elsewhere";
  if (target.closest(FIELDS)) return "field";
  return target.closest("button, a[href]") ? "pressable" : "elsewhere";
}

/**
 * Null if the key isn't ours. Somebody who types meanwhile, such as in a search,
 * moves nothing with it, and Enter on a button or a link does what that is for.
 */
export function moveKey(
  key: string,
  at: KeyboardAt,
  /** With the keys or by a tap, and not by a drag. */
  isChoosing: boolean,
): "cancel" | "drop" | Arrow | null {
  if (key === "Escape") return "cancel";
  if (!isChoosing || at === "field") return null;
  if (key === "Enter") return at === "pressable" ? null : "drop";
  return ARROWS[key] ?? null;
}

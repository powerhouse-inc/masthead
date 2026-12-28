/** The words that somebody has marked in the text, also once they press here. */
import { useSyncExternalStore, type RefObject } from "react";

const subscribe = (onChange: () => void) => {
  document.addEventListener("selectionchange", onChange);
  // Firefox tells only the field.
  document.addEventListener("select", onChange, true);
  return () => {
    document.removeEventListener("selectionchange", onChange);
    document.removeEventListener("select", onChange, true);
  };
};

/** Where they begin and end. Null if there are none, or only a space. */
export function useMarked(
  input: RefObject<HTMLTextAreaElement | null>,
): readonly [from: number, to: number] | null {
  // As a text, so that it is the same as long as nothing changes.
  const at = useSyncExternalStore(subscribe, () => {
    const area = input.current;
    if (!area) return "";
    const { selectionStart: from, selectionEnd: to, value } = area;
    return value.slice(from, to).trim() === "" ? "" : `${from} ${to}`;
  });
  if (at === "") return null;
  const [from, to] = at.split(" ").map(Number);
  return [from, to];
}

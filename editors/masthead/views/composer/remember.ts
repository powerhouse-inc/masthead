/** A few words that aren't part of the post yet, such as a note being typed. */
import { useSyncExternalStore } from "react";
import { useDrafts } from "./drafts.js";
import type { SmallName } from "./beside.js";
import type { SmallText } from "./small.js";

/** Like a state, and still there after a reload or another screen. */
export function useRemembered(
  postId: string,
  name: SmallName,
): [text: string, set: SmallText["set"], isKept: boolean] {
  const text = useDrafts().small(postId, name);
  const now = useSyncExternalStore(text.subscribe, text.get);
  return [now, text.set, text.isKept()];
}

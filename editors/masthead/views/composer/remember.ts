/** A few words that aren't part of the post yet, such as a note being typed. */
import { useSyncExternalStore } from "react";
import { useDrafts } from "./drafts.js";
import type { SmallName } from "./open-drafts.js";
import type { SmallText } from "./small.js";

/** Like a state, and still there after a reload or another screen. */
export function useRemembered(
  postId: string,
  name: SmallName,
): [string, SmallText["set"]] {
  const text = useDrafts().small(postId, name);
  return [useSyncExternalStore(text.subscribe, text.get), text.set];
}

/** Tells the others that this post is open here, and whether one is writing. */
import { useEffect } from "react";
import { useReady } from "../../lib/use-newsroom.js";
import type { DraftView } from "./draft.js";

/** So long after the last key somebody still counts as writing. */
const LINGER = 6000;

export function usePresence(postId: string, words: DraftView["words"]) {
  const { lookAt } = useReady();
  useEffect(() => {
    lookAt(postId);
    return () => lookAt(null);
  }, [postId, lookAt]);

  useEffect(() => {
    const field = document.activeElement;
    if (!(field instanceof HTMLTextAreaElement) || field.readOnly) return;
    lookAt(postId, true);
    const timer = setTimeout(() => lookAt(postId), LINGER);
    return () => clearTimeout(timer);
  }, [postId, words, lookAt]);
}

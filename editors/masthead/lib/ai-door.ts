/**
 * Which part of the AI is open on which post. The palette, the desk and New post
 * open it from outside of the Composer, so it stands beside all of them. It
 * lasts as long as the tab: whoever comes back to a post finds it as it was.
 */
import { useSyncExternalStore } from "react";

export const TASKS = [
  { id: "draft", label: "Draft", command: "Draft this post with the AI" },
  { id: "rewrite", label: "Rewrite", command: "Rewrite the text with the AI" },
  { id: "teasers", label: "Teasers", command: "Write teasers with the AI" },
  { id: "check", label: "Check", command: "Check the text with the AI" },
  { id: "image", label: "Image", command: "Make an image with the AI" },
  { id: "video", label: "Video", command: "Make a video with the AI" },
] as const;
export type Task = (typeof TASKS)[number]["id"];

const open = new Map<string, Task>();
const listeners = new Set<() => void>();
const tell = () => {
  for (const listener of [...listeners]) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const aiDoor = {
  open(postId: string, task: Task) {
    open.set(postId, task);
    tell();
  },
  close(postId: string) {
    open.delete(postId);
    tell();
  },
};

/** The open part, or null. */
export const useAiDoor = (postId: string): Task | null =>
  useSyncExternalStore(subscribe, () => open.get(postId) ?? null);

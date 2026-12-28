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
/** How often somebody has asked for the AI of a post, and how often it came. */
const calls = new Map<string, number>();
const answered = new Map<string, number>();
const callsOf = (postId: string) => calls.get(postId) ?? 0;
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
    calls.set(postId, callsOf(postId) + 1);
    tell();
  },
  close(postId: string) {
    open.delete(postId);
    tell();
  },
  /** For a phone: the AI is in sight, or was since it was last asked for. */
  answer: (postId: string) => void answered.set(postId, callsOf(postId)),
  answered: (postId: string) => answered.get(postId) ?? 0,
};

/** The open part, or null. */
export function useAiDoor(postId: string): Task | null {
  const now = () => open.get(postId) ?? null;
  return useSyncExternalStore(subscribe, now, now);
}
/** Another number each time that somebody asks for it, also for the same part. */
export function useAiCalls(postId: string): number {
  const now = () => callsOf(postId);
  return useSyncExternalStore(subscribe, now, now);
}

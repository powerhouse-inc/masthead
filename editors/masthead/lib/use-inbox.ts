/** The question before an email, about the post as it is at the press. */
import { useCallback } from "react";
import { useSure } from "../ui/Sure.js";
import { inboxQuestion, isEmailWanted } from "./audience.js";
import { roomOf } from "./room.js";
import { useLatest } from "./use-newsroom.js";

export type InboxStep = Parameters<typeof inboxQuestion>[3];

/** Ends in whether somebody wants it, at once if no email goes out by that. */
export function useInbox() {
  const latest = useLatest();
  const sure = useSure();
  return useCallback(
    (postId: string, step: InboxStep) =>
      isEmailWanted(sure, () => {
        const ready = latest();
        if (ready.status !== "ready") return null;
        const post = ready.posts.find(({ id }) => id === postId);
        const now = Date.now() + ready.offset;
        return post
          ? inboxQuestion(post.state, roomOf(ready), now, step)
          : null;
      }),
    [latest, sure],
  );
}

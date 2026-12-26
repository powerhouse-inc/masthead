/** What makes the colors of each text, from the post that the server has. */
import { useCallback, useMemo } from "react";
import { isMarked } from "../../lib/ink.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { useRoom } from "../../lib/use-newsroom.js";
import { wordsOf, type Field } from "../../lib/words.js";
import type { Coloring } from "./InkField.js";
import { approvedWords } from "./typed.js";

export function useColoring(post: PostDoc): (field: Field) => Coloring {
  const room = useRoom();
  const approved = useMemo(() => approvedWords(post, room), [post, room]);
  const saved = useMemo(() => wordsOf(post.state), [post]);
  const marks = isMarked(post.state);
  return useCallback(
    (field) => ({
      // Planning is no part of what anybody approves.
      isMarked: marks && field !== "brief",
      approved: approved ? (approved[field] ?? null) : null,
      saved: saved[field] ?? "",
      authors: post.authors[field] ?? [],
      me: room.me.id,
    }),
    [approved, saved, marks, post, room.me.id],
  );
}

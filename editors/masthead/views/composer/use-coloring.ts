/** What makes the colors of each text, from the post that the server has. */
import { useCallback, useEffect, useMemo, useState } from "react";
import { isMarked } from "../../lib/ink.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { useRoom } from "../../lib/use-newsroom.js";
import { wordsOf, type Field } from "../../lib/words.js";
import type { Coloring } from "./InkField.js";
import { approvedWords } from "./typed.js";

/** So long the blue takes to turn black, in ui/composer.css. */
const DRY = 900;

/** Right after an approval, the post as it was a moment before. */
function useWet(post: PostDoc): PostDoc | null {
  const [last, setLast] = useState(post);
  const [wet, setWet] = useState<PostDoc | null>(null);
  if (last !== post) {
    setLast(post);
    const isApproval =
      last.state.status === "IN_REVIEW" && post.state.status === "APPROVED";
    setWet(isApproval ? last : null);
  }
  useEffect(() => {
    if (!wet) return;
    const timer = setTimeout(() => setWet(null), DRY);
    return () => clearTimeout(timer);
  }, [wet]);
  return wet;
}

export function useColoring(post: PostDoc): (field: Field) => Coloring {
  const room = useRoom();
  const wet = useWet(post);
  const from = wet ?? post;
  const approved = useMemo(() => approvedWords(from, room), [from, room]);
  const saved = useMemo(() => wordsOf(from.state), [from]);
  const marks = isMarked(from.state);
  const isDrying = wet !== null;
  return useCallback(
    (field) => ({
      // Planning is no part of what anybody approves.
      isMarked: marks && field !== "brief",
      approved: approved ? (approved[field] ?? null) : null,
      saved: saved[field] ?? "",
      authors: from.authors[field] ?? [],
      me: room.me.id,
      isDrying,
    }),
    [approved, saved, marks, from, room.me.id, isDrying],
  );
}

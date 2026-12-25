/** One line that becomes an idea. It is kept until it has. */
import { useCallback, useState } from "react";
import { can } from "../../../lib/roles.js";
import { createOnce, freshAttempt, type Attempt } from "./create-once.js";
import { forTheTab, keep, readKept } from "./kept.js";
import type { Refusal } from "./newsroom.js";
import {
  useAct,
  useLatest,
  useReady,
  useRoom,
  wordsOf,
} from "./use-newsroom.js";

interface Line {
  text: string;
  /** Of this text. Another text is another idea, and never writes over one. */
  attempt: Attempt | null;
}

const isLine = (value: unknown): value is Line =>
  typeof value === "object" &&
  value !== null &&
  "text" in value &&
  typeof value.text === "string" &&
  "attempt" in value;

const failedSays = (refusal: Refusal) =>
  refusal.code === "FAILED"
    ? "We couldn’t hear whether that worked. Try again: it is saved only once."
    : wordsOf(refusal);

/** Each place where one can type an idea keeps its own. */
export function useIdea(where: "page" | "palette") {
  const { publication, actions } = useReady();
  const { me } = useRoom();
  const latest = useLatest();
  const { act, isBusy } = useAct();
  const key = `masthead:idea:${where}:${publication.id}:${me.id}`;
  const [line, setLine] = useState<Line>(
    () => readKept(forTheTab, key, isLine) ?? { text: "", attempt: null },
  );
  const [refused, setRefused] = useState<string | null>(null);

  const put = useCallback(
    (next: Line) => {
      setLine(next);
      keep(forTheTab, key, next.text === "" ? null : next);
    },
    [key],
  );
  const type = useCallback(
    (text: string) => {
      setRefused(null);
      put({ text, attempt: null });
    },
    [put],
  );

  /** Ends in whether it is an idea now. */
  async function save(text = line.text): Promise<boolean> {
    const title = text.trim();
    if (title === "" || isBusy) return false;
    setRefused(null);
    const isAgain = line.text.trim() === title && line.attempt !== null;
    const attempt = isAgain && line.attempt ? line.attempt : freshAttempt();
    const answer = await act(
      () =>
        createOnce(
          latest,
          { title, brief: "", status: "IDEA", destinations: [], slot: null },
          attempt,
          (tried) => put({ text, attempt: { ...tried } }),
        ),
      {
        done: `“${title}” is an idea now. You find it on the board.`,
        // Only editors may put a post away again.
        undo: can(me.role, "archive", false)
          ? ({ postId }) => actions.archive(postId)
          : undefined,
        refused: (refusal) => setRefused(failedSays(refusal)),
      },
    );
    if (answer.ok) put({ text: "", attempt: null });
    return answer.ok;
  }
  return { text: line.text, type, save, isBusy, refused };
}

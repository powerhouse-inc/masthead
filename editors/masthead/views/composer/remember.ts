/** A few words that aren't part of the post yet, such as a note being typed. */
import { useCallback, useState } from "react";
import { useReady } from "../../lib/use-newsroom.js";
import { keptText } from "./keeper.js";

/** Like a state, and still there after a reload or another screen. */
export function useRemembered(
  postId: string,
  name: string,
): [string, (text: string) => void] {
  const { publication, me } = useReady();
  const [kept] = useState(() =>
    keptText(localStorage, publication.id, me.id, postId, name),
  );
  const [text, setText] = useState(kept.read);
  const set = useCallback(
    (next: string) => {
      setText(next);
      kept.write(next);
    },
    [kept],
  );
  return [text, set];
}

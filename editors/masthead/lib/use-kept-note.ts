/**
 * A few words about a post that aren't sent yet, such as what should change.
 * They are kept on the device, so they survive a panel that somebody closes,
 * another screen and a reload.
 *
 * The key is that of the Composer's `useRemembered`, so what somebody starts to
 * write on the Desk or the Board is there in the Composer as well, and it goes
 * with everything else of theirs when they sign out.
 */
import { useCallback, useState } from "react";
import { useReady } from "./use-newsroom.js";

const keyOf = (...parts: string[]) =>
  `masthead:words:${parts.map(encodeURIComponent).join(":")}:`;

function stored(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

/** Like a state. */
export function useKeptNote(
  postId: string,
  name: string,
): [string, (text: string) => void] {
  const { publication, me } = useReady();
  const key = keyOf(publication.id, me.id, `${postId}/${name}`);
  const [text, setText] = useState(() => stored(key));
  const set = useCallback(
    (next: string) => {
      setText(next);
      try {
        if (next) localStorage.setItem(key, next);
        else localStorage.removeItem(key);
      } catch {
        // It is still on the screen.
      }
    },
    [key],
  );
  return [text, set];
}

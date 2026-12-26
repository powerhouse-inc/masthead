/**
 * What somebody types after "Start writing", while the page of the new post is
 * still on its way. Its letters would count as shortcuts otherwise, and lead
 * somewhere else. The page gets them once its cursor is there.
 */
import { hasAltGr } from "./commands.js";

type Pressed = Pick<
  KeyboardEvent,
  "key" | "ctrlKey" | "metaKey" | "altKey" | "repeat"
> & { getModifierState?: (name: string) => boolean };

export function createTypeAhead() {
  let isListening = false;
  let postId: string | null = null;
  let typed: string[] = [];
  return {
    begin() {
      isListening = true;
      postId = null;
      typed = [];
    },
    /** The post is there. Without `isShown`, somebody has gone elsewhere. */
    isFor(id: string, isShown = true) {
      postId = isShown || typed.length > 0 ? id : null;
      isListening &&= isShown;
    },
    /** Whether this post's page should have the cursor in it. */
    isAwaited: (id: string) => postId === id,
    /** Keeps a key. False if it is none of its own. */
    take(pressed: Pressed): boolean {
      const { key, ctrlKey, metaKey, altKey, repeat } = pressed;
      if (!isListening) return false;
      // AltGr is told as Ctrl and Alt on Windows, and writes a sign.
      if (!hasAltGr(pressed) && (ctrlKey || metaKey || altKey)) return false;
      if (key === "Backspace") typed.pop();
      else if (key === "Enter") {
        // It may still be the one that started the post.
        if (!repeat && typed.length > 0) typed.push("\n");
      } else if ([...key].length === 1) typed.push(key);
      else return false;
      return true;
    },
    /** Ends it, with what was typed. */
    end(): string {
      const words = typed.join("");
      isListening = false;
      postId = null;
      typed = [];
      return words;
    },
  };
}

/** One for the page: there is only one keyboard. */
export const typeAhead = createTypeAhead();

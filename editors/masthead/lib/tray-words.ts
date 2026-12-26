/** What to say of a draft or an idea that isn't a post yet, and what to do. */
import { oursIn, sameWords } from "./create-once.js";
import type { NewDraft } from "./new-draft.js";
import type { PostDoc } from "./newsroom.js";
import type { DraftItem, IdeaItem } from "./tray.js";

export interface DraftWords {
  text: string;
  /**
   * `open` the post, `retry` with the same origin, or `go-on` with it on the
   * screen. Null while it is on its way.
   */
  next: "open" | "retry" | "go-on" | null;
  postId: string | null;
}

const LONGEST = 40;

/** Its title, or how its brief begins. */
function nameOf({ title, brief }: NewDraft): string {
  if (title.trim() !== "") return ` “${title.trim()}”`;
  const words = brief.trim();
  if (words === "") return " without a title";
  if (words.length <= LONGEST) return ` “${words}”`;
  return ` “${words.slice(0, LONGEST).replace(/[\s,.;:]+\S*$/, "")}…”`;
}

/** Whether the last try asked for the words that are there now. */
const isSent = ({ title, brief, places, attempt }: NewDraft) =>
  attempt.tries.some((wanted) =>
    sameWords(wanted, {
      title: title.trim(),
      brief: brief.trim(),
      destinations: places,
    }),
  );

export function draftSays(
  { draft, state, why }: DraftItem,
  posts: readonly PostDoc[],
  me: string,
): DraftWords {
  const post = `Your post${nameOf(draft)}`;
  const and = why === null ? "" : ` ${why}`;
  if (state === "sending") {
    return { text: `${post} is on its way.`, next: null, postId: null };
  }
  if (state !== "unheard") {
    const text =
      state === "open"
        ? `${post} isn’t finished.`
        : `${post} isn’t there yet.${and}`;
    return { text, next: "go-on", postId: null };
  }
  const postId = oursIn(posts, draft.attempt, me)?.id ?? null;
  if (postId === null) {
    return { text: `${post} may be there already.`, next: "retry", postId };
  }
  return isSent(draft)
    ? { text: `${post} is there already.`, next: "open", postId }
    : {
        text: `${post} is there already, but without your last changes.`,
        next: "retry",
        postId,
      };
}

export const ideaSays = ({ title, state, why }: IdeaItem): string =>
  `${state === "unheard" ? "Maybe not saved" : "Not saved"}: “${title}”.${why === null ? "" : ` ${why}`}`;

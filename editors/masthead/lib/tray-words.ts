/** What to say of a draft or an idea that isn't a post yet, and what to do. */
import { isAsLeft, oursIn, sameWords } from "./create-once.js";
import type { NewDraft } from "./new-draft.js";
import type { PostDoc } from "./newsroom.js";
import type { DraftItem, IdeaItem } from "./tray.js";

/**
 * - `open`: the post. The draft goes if the post has its words.
 * - `retry`, `update`: sends it again, with the same origin.
 * - `apart`: it becomes a post of its own, beside the one that is there.
 * - `go-on`: it comes on the screen.
 * - `another`: a fresh one, and this stays where it is.
 * - `throw`: its words are gone. `hide`: they are in the post.
 */
export type RowButton =
  | "open"
  | "retry"
  | "update"
  | "apart"
  | "go-on"
  | "another"
  | "throw"
  | "hide";

export interface DraftWords {
  text: string;
  buttons: { does: RowButton; label: string }[];
  /** The post that it has become, once the snapshot shows it. */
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

/** Whether the post says what the draft says. Its slot is no word of anybody's. */
export const hasItsWords = (
  { title, brief, places }: NewDraft,
  { state }: PostDoc,
): boolean =>
  sameWords(state, {
    title: title.trim(),
    brief: brief.trim(),
    destinations: places,
  });

/** What is lost with the draft. */
function lostWith({ title, brief }: NewDraft): string {
  const hasBrief = brief.trim() !== "";
  if (title.trim() === "") return hasBrief ? "the brief" : "this draft";
  return hasBrief ? "title and brief" : "the title";
}

/** What was thrown away, and what is still there. */
export function thrownSays({ draft, state }: DraftItem): string {
  const and = draft.title.trim() !== "" && draft.brief.trim() !== "";
  const text = `Your draft${nameOf(draft)} is thrown away${and ? ", with its brief" : ""}.`;
  return state === "unheard"
    ? `${text} If a try of it got through, you find that on the board.`
    : text;
}

const ANOTHER = { does: "another", label: "Start another" } as const;
const APART = { does: "apart", label: "Keep it as another post" } as const;

export function draftSays(
  { draft, state, why }: DraftItem,
  posts: readonly PostDoc[],
  me: string,
): DraftWords {
  const post = `Your post${nameOf(draft)}`;
  const away = {
    does: "throw",
    label: `Throw away ${lostWith(draft)}`,
  } as const;
  if (state === "sending") {
    return { text: `${post} is on its way.`, buttons: [], postId: null };
  }
  if (state !== "unheard") {
    const and = why === null ? "" : ` ${why}`;
    const text =
      state === "open"
        ? `${post} isn’t finished.`
        : `${post} isn’t there yet.${and}`;
    const goOn = { does: "go-on", label: "Go on with it" } as const;
    return { text, buttons: [goOn, away], postId: null };
  }
  const found = oursIn(posts, draft.attempt, me);
  if (!found) {
    const again = { does: "retry", label: "Try again" } as const;
    const text = `${post} may be there already.`;
    return { text, buttons: [again, ANOTHER, away], postId: null };
  }
  const postId = found.id;
  const open = { does: "open", label: "Open it" } as const;
  if (hasItsWords(draft, found)) {
    const hide = { does: "hide", label: "Hide this" } as const;
    const text = `${post} is there already.`;
    return { text, buttons: [open, ANOTHER, hide], postId };
  }
  if (!isAsLeft(found.state, draft.attempt.tries)) {
    const text = `${post} is there, and was changed since.`;
    return { text, buttons: [open, APART, away], postId };
  }
  const update = { does: "update", label: "Bring it up to date" } as const;
  const text = `${post} is there with your earlier text.`;
  return { text, buttons: [update, APART, away], postId };
}

export const ideaSays = ({ title, state, why }: IdeaItem): string =>
  `${state === "unheard" ? "Maybe not saved" : "Not saved"}: “${title}”.${why === null ? "" : ` ${why}`}`;

/** Which of a post's texts goes to the server by which action. */
import type { Answering, Ready, Seen } from "../../lib/newsroom.js";
import { idIn, isAlt, isPlace, tagsIn, type Field } from "../../lib/words.js";
import type { PostTexts } from "./texts.js";

type Actions = Ready["actions"];

export interface Send {
  /** The same for the same kind of text. */
  key: string;
  fields: Field[];
  /** Ends in the new `contentRevision`, but for a brief. */
  run: (actions: Actions, on: Seen) => Answering<number | void>;
}

const TOGETHER = new Set<Field>(["title", "excerpt", "body", "tags"]);
const changeOf = (field: Field, text: string) => ({
  [field]: field === "tags" ? tagsIn(text) : text,
});

/** What to send for these fields, in this order, one after another. */
export function sendsFor(
  postId: string,
  open: readonly Field[],
  texts: PostTexts,
): Send[] {
  const { word } = texts;
  const sends: Send[] = [];
  const add = (key: string, fields: Field[], run: Send["run"]) =>
    sends.push({ key, fields, run });
  const together = open.filter(
    (field) => TOGETHER.has(field) && !texts.isApart(field),
  );
  if (together.length > 0) {
    const changes = together.map((field) => changeOf(field, word(field)));
    const change = Object.assign({}, ...changes) as ReturnType<typeof changeOf>;
    add("text", together, (actions, on) =>
      actions.editPost(postId, change, on),
    );
  }
  for (const field of open) {
    const text = word(field);
    if (TOGETHER.has(field)) {
      if (together.includes(field)) continue;
      add(field, [field], (actions, on) =>
        actions.editPost(postId, changeOf(field, text), on),
      );
    } else if (field === "slug") {
      // By itself, as a wrong one must not hold up the text.
      const slug = text.trim() || null;
      add(field, [field], (actions, on) =>
        actions.editPost(postId, { slug }, on),
      );
    } else if (field === "brief") {
      const was = texts.saved(field);
      add(field, [field], (actions) => actions.editBrief(postId, text, was));
    } else if (isPlace(field)) {
      const change = { text: text.trim() === "" ? null : text };
      add(field, [field], (actions, on) =>
        actions.editDestination(postId, idIn(field), change, on),
      );
    } else if (isAlt(field)) {
      add(field, [field], (actions, on) =>
        actions.describeMedia(postId, idIn(field), text, on),
      );
    }
  }
  return sends;
}

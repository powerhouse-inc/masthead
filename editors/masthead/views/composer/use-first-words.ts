/** After "Start writing", the cursor is where the first words belong. */
import { useEffect, type RefObject } from "react";
import { firstWords, typeAhead } from "../../lib/type-ahead.js";
import type { Draft } from "./draft.js";
import { PATIENCE, targetOf } from "./goal.js";
import { typeInto } from "./typing.js";

const areaOf = (page: ParentNode, part: "title" | "text") => {
  const target = targetOf(page, part);
  return target instanceof HTMLTextAreaElement ? target : null;
};

/**
 * At the end of what is there, as if it had been typed in the field. Without a
 * field, the words go into the post all the same.
 */
function typeAt(
  area: HTMLTextAreaElement | null,
  text: string,
  draft: Draft,
  field: "title" | "body",
) {
  if (text === "") return;
  if (!area) {
    const now = draft.view().words[field] ?? "";
    draft.write(field, now + text, now);
    return;
  }
  const at = area.value.length;
  typeInto(area, {
    ...{ from: at, to: at, text },
    select: [text.length, text.length],
  });
}

/**
 * In the headline as long as it is empty, else in the text, together with what
 * was typed while the page was on its way. All of it happens between two keys,
 * once both fields are there: until then the page keeps every key, and from
 * then on the field with the cursor gets it.
 */
export function useFirstWords(
  draft: Draft,
  page: RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    const element = page.current;
    let left = PATIENCE;
    const look = () => {
      if (!element || !typeAhead.isAwaited(draft.postId)) return;
      const title = areaOf(element, "title");
      const body = areaOf(element, "text");
      if (!(title && body) && left-- > 0) {
        requestAnimationFrame(look);
        return;
      }
      const hasTitle = (draft.view().words.title ?? "").trim() !== "";
      const words = firstWords(typeAhead.end(), hasTitle);
      typeAt(title, words.title, draft, "title");
      if (words.text !== null) typeAt(body, words.text, draft, "body");
      const last = words.text === null ? title : body;
      last?.scrollIntoView({ block: "center" });
      last?.focus({ preventScroll: true });
    };
    requestAnimationFrame(look);
  }, [draft, page]);
}

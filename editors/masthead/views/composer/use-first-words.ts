/** After "Start writing", the cursor is where the first words belong. */
import { useEffect, type RefObject } from "react";
import { typeAhead } from "../../lib/type-ahead.js";
import type { Draft } from "./draft.js";
import { focusAt } from "./goal.js";
import { typeInto } from "./typing.js";

/** At the end of what is there, as if it had been typed in the field. */
function typeAt(element: HTMLElement | null, text: string) {
  if (!(element instanceof HTMLTextAreaElement) || text === "") return;
  const at = element.value.length;
  typeInto(element, {
    ...{ from: at, to: at, text },
    select: [text.length, text.length],
  });
}

/**
 * In the headline as long as it is empty, else in the text, together with what
 * was typed while the page was on its way.
 */
export function useFirstWords(
  draft: Draft,
  page: RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    const element = page.current;
    if (!element || !typeAhead.isAwaited(draft.postId)) return;
    const hasTitle = (draft.view().words.title ?? "").trim() !== "";
    if (hasTitle) {
      return focusAt(element, "text", null, (text) =>
        typeAt(text, typeAhead.end()),
      );
    }
    focusAt(element, "title", null, (title) => {
      // As in the headline itself, Enter leads on to the text.
      const [first, ...more] = typeAhead.end().split("\n");
      typeAt(title, first);
      if (more.length === 0) return;
      focusAt(element, "text", null, (text) => typeAt(text, more.join("\n")));
    });
  }, [draft, page]);
}

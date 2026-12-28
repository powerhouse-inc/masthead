/** To the words that a remark is about: marked in the text, and in sight. */
import { useCallback, type RefObject } from "react";
import { placesOf } from "../../../lib/places.js";
import { idIn, isPlace, type Field } from "../../../lib/words.js";
import type { Draft } from "../draft.js";
import { PATIENCE } from "../goal.js";
import { fieldOf } from "../typed.js";
import { findQuote } from "./fit.js";

/** The tab that shows this text. Null if the post has no place. */
function tabOf(field: Field, draft: Draft): string | null {
  if (isPlace(field)) return idIn(field);
  const { post, words } = draft.view();
  const places = placesOf(post.state);
  const showing = places.find((one) => fieldOf(one, words) === field);
  return showing?.channelId ?? null;
}

/** The line of the coloured text below the field, which has the same height. */
const lineAt = (area: HTMLElement, text: string, at: number) =>
  area.parentElement?.querySelector(".mh-mirror")?.children[
    text.slice(0, at).split("\n").length - 1
  ];

export function useWords({
  draft,
  page,
  choose,
  onText,
}: {
  draft: Draft;
  page: RefObject<HTMLElement | null>;
  choose: (channelId: string) => void;
  /** Shows the text, where a phone shows something else. */
  onText: () => void;
}) {
  return useCallback(
    (field: Field, quote: string): boolean => {
      if (findQuote(draft.view().words[field] ?? "", quote) === null) {
        return false;
      }
      const tab = tabOf(field, draft);
      if (tab !== null) choose(tab);
      onText();
      let left = PATIENCE;
      const look = () => {
        const area = page.current?.querySelector<HTMLTextAreaElement>(
          `.mh-cx-body[data-field="${CSS.escape(field)}"] textarea`,
        );
        if (!area || area.getClientRects().length === 0) {
          if (left-- > 0) requestAnimationFrame(look);
          return;
        }
        const at = findQuote(area.value, quote);
        if (!at) return;
        area.focus({ preventScroll: true });
        area.setSelectionRange(...at);
        const line = lineAt(area, area.value, at[0]) ?? area;
        line.scrollIntoView({ block: "center" });
      };
      requestAnimationFrame(look);
      return true;
    },
    [draft, page, choose, onText],
  );
}

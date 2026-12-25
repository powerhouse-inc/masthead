/**
 * A message as a rich text block, which takes text literally: `*`, `_` or
 * `<!channel>` stay as they are, also beside a file.
 * https://docs.slack.dev/reference/block-kit/blocks/rich-text-block
 */
import { addressesIn } from "../../../lib/text.js";

const BROADCAST = /(?<![\w@])@(channel|here|everyone)\b/g;

type Element =
  | { type: "text"; text: string }
  | { type: "link"; url: string }
  | { type: "broadcast"; range: string };

/** A piece of text without links, with its broadcasts if they may notify. */
function wordsOf(text: string, allowEveryone: boolean): Element[] {
  // Every second part is what the pattern's group caught.
  const parts = allowEveryone ? text.split(BROADCAST) : [text];
  return parts.flatMap((part, at): Element[] => {
    if (at % 2 === 1) return [{ type: "broadcast", range: part }];
    return part === "" ? [] : [{ type: "text", text: part }];
  });
}

export function blocksOf(text: string, allowEveryone: boolean) {
  const elements: Element[] = [];
  let from = 0;
  for (const [start, end] of addressesIn(text)) {
    elements.push(...wordsOf(text.slice(from, start), allowEveryone), {
      type: "link",
      url: text.slice(start, end),
    });
    from = end;
  }
  elements.push(...wordsOf(text.slice(from), allowEveryone));
  return [
    {
      type: "rich_text",
      elements: [{ type: "rich_text_section", elements }],
    },
  ];
}

/** The story that Medium gets, for the piece and for its preview. */
import type { PublishInput } from "../../integrations/types.js";
import { escapeHtml } from "../html.js";

/** The title of a story is part of its content. */
export const storyOf = (
  { title, html }: Pick<PublishInput, "title" | "html">,
  picture?: { url: string; alt: string },
): string =>
  [
    `<h1>${escapeHtml(title)}</h1>`,
    picture &&
      `<figure><img src="${escapeHtml(picture.url)}" alt="${escapeHtml(picture.alt)}"></figure>`,
    html,
  ]
    .filter(Boolean)
    .join("\n");

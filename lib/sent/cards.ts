/**
 * The card below a post that links to the main one, where the piece makes it
 * and not the platform. For the pieces and for the previews.
 */
import {
  DESCRIPTION_LENGTH,
  TITLE_LENGTH,
} from "../../integrations/linkedin/limits.js";
import type { PublishInput } from "../../integrations/types.js";
import { shorten } from "../text.js";

export interface Card {
  title: string;
  description: string;
}

type Given = Pick<
  PublishInput,
  "role" | "title" | "excerpt" | "link" | "media"
>;

/**
 * A teaser or copy shows a card of the main post, with its image as the
 * thumbnail if that is small enough. A video or several images can't go into a
 * card, so those are shown and the link stays in the text. A post of its own
 * shows its image, with alt text.
 */
export function blueskyCard(input: Given): (Card & { uri: string }) | null {
  const { role, link, title, excerpt, media } = input;
  const isPointing = role === "TEASER" || role === "COPY";
  const fits = media.length <= 1 && media.every(({ kind }) => kind === "IMAGE");
  if (link === undefined || !isPointing || !fits) return null;
  return {
    uri: link,
    title: title || (URL.parse(link)?.host ?? link),
    description: excerpt,
  };
}

const shortened = (text: string, max: number) =>
  shorten(text.trim(), max, ({ length }) => length);

/**
 * LinkedIn doesn't look at a link itself, so the card has only what is given
 * here. A video, or more than one image, takes its place.
 */
export function linkedinCard(input: Given): (Card & { source: string }) | null {
  const { link, title, excerpt, media } = input;
  if (!link || media.length > 1 || media[0]?.kind === "VIDEO") return null;
  const heading = shortened(title, TITLE_LENGTH);
  return {
    source: link,
    // "…" alone is what is left of a title that is one long link.
    title: heading && heading !== "…" ? heading : new URL(link).hostname,
    description: shortened(excerpt, DESCRIPTION_LENGTH),
  };
}

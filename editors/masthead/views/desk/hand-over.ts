/** All that a person needs to publish a post by hand, as it was approved. */
import type { CopyMedia, PlaceCopy } from "../../lib/newsroom.js";
import type { PostState } from "../../lib/newsroom.js";

export interface HandedOver {
  title: string;
  /** Null if nobody has written one. */
  summary: string | null;
  text: string;
  html: string;
  /** Masthead's own copy of the file. */
  image: CopyMedia | null;
  /** The live address of the main post, for a copy of it. */
  link: string | null;
}

/**
 * From the sealed copy, and never made anew from the post: what is pasted has to
 * be exactly what somebody has approved.
 */
export const handedOver = ({
  title,
  excerpt,
  text,
  html,
  link,
  media,
}: PlaceCopy): HandedOver => ({
  ...{ title, text, html, link },
  summary: excerpt.trim() || null,
  image: media.at(0) ?? null,
});

const EXTENSIONS: Partial<Record<string, string>> = { "image/jpeg": "jpg" };

/** For the image once it is on the person's computer. */
export const fileName = (
  { slug }: Pick<PostState, "slug">,
  { kind, mimeType }: Pick<CopyMedia, "kind" | "mimeType">,
): string =>
  `${slug ?? (kind === "IMAGE" ? "image" : "video")}.${EXTENSIONS[mimeType] ?? mimeType.slice(mimeType.indexOf("/") + 1)}`;

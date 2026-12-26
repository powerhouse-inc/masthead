/** All that a person needs to publish a post by hand. */
import { compose } from "../../../../lib/compose.js";
import { publishInput } from "../../../../lib/publish-input.js";
import type { PostState } from "../../lib/newsroom.js";
import type { Room } from "../../lib/room.js";

type Media = PostState["media"][number];

export interface HandedOver {
  title: string;
  /** Null if nobody has written one. */
  summary: string | null;
  text: string;
  html: string;
  image: Media | null;
  /** The live address of the main post, for a copy of it. */
  link: string | null;
  /** The text still has `{link}` in it, as there is no link yet. */
  lacksLink: boolean;
}

/** The same as a piece would get. Null if the place isn't available any more. */
export function handOver(
  state: PostState,
  channelId: string,
  room: Room,
): HandedOver | null {
  const module = room.moduleOf(channelId);
  const isThere = state.destinations.some((one) => one.channelId === channelId);
  if (!module || !isThere) return null;
  const main = state.destinations.find(({ role }) => role === "MAIN");
  const url = state.deliveries.find(
    (one) => one.channelId === main?.channelId,
  )?.url;
  const { title, excerpt, text, html, link } = publishInput(
    state,
    channelId,
    module,
    {
      link: url && URL.canParse(url) ? url : null,
      addressOf: ({ ref }) => ref,
      deliveryId: channelId,
    },
  );
  return {
    title,
    summary: excerpt.trim() || null,
    text,
    html,
    image: compose(state, channelId, module).media,
    link: link ?? null,
    lacksLink: text.includes("{link}"),
  };
}

const EXTENSIONS: Partial<Record<string, string>> = { "image/jpeg": "jpg" };

/** For the image once it is on the person's computer. */
export const fileName = (
  { slug }: Pick<PostState, "slug">,
  { kind, mimeType }: Media,
): string =>
  `${slug ?? (kind === "IMAGE" ? "image" : "video")}.${EXTENSIONS[mimeType] ?? mimeType.slice(mimeType.indexOf("/") + 1)}`;

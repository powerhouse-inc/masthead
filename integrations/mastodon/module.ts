import { addressesIn, countWithLink } from "../../lib/text.js";
import { ourPiece } from "../piece.js";
import type { IntegrationModule } from "../types.js";
import { IMAGE, LINK_LENGTH, MAX_LENGTH, VIDEO } from "./limits.js";

/** `@name@server`. Mastodon counts it as `@name`. */
const MENTION =
  /(?<![=/\p{L}\p{N}_])(@\w+(?:[.-]+\w+)*)@[\p{L}\p{N}_]+(?:[.-]+[\p{L}\p{N}_]+)*/gu;

const countText = countWithLink(LINK_LENGTH);

function count(text: string): number {
  const links = addressesIn(text);
  let length = links.length * LINK_LENGTH;
  let from = 0;
  for (const [start, end] of [...links, [text.length, text.length]]) {
    length += countText(text.slice(from, start).replace(MENTION, "$1"));
    from = end;
  }
  return length;
}

export const mastodon: IntegrationModule = {
  id: "mastodon",
  name: "Mastodon",
  category: "social",
  summary: "Post to your account on any Mastodon server.",
  content: {
    shape: "short",
    roles: ["TEASER", "POST"],
    maxLength: MAX_LENGTH,
    count,
    links: "clickable",
    returnsLink: "always",
    canonical: false,
    image: { use: "optional", ...IMAGE },
    video: { use: "optional", ...VIDEO },
  },
  delivery: ourPiece("mastodon"),
  notes: [
    "Free. You need an access token, which you make in your account's preferences under Development.",
    "Posts have up to 500 characters, and every link counts as 23.",
  ],
};

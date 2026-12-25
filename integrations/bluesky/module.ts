import { countWithLink } from "../../lib/text.js";
import { ourPiece } from "../piece.js";
import type { IntegrationModule } from "../types.js";
import {
  IMAGE,
  LINK_LENGTH,
  MAX_LENGTH,
  VIDEO,
  VIDEO_SECONDS,
} from "./limits.js";

export const bluesky: IntegrationModule = {
  id: "bluesky",
  name: "Bluesky",
  category: "social",
  summary: "Post to your Bluesky account.",
  content: {
    shape: "short",
    roles: ["TEASER", "POST"],
    maxLength: MAX_LENGTH,
    count: countWithLink(LINK_LENGTH),
    links: "clickable",
    returnsLink: "always",
    canonical: false,
    image: { use: "optional", ...IMAGE },
    video: { use: "optional", ...VIDEO, maxSeconds: VIDEO_SECONDS },
  },
  delivery: ourPiece("bluesky"),
  notes: [
    "Free. You need an app password, which you make in Bluesky's settings.",
    "Posts have up to 300 characters, and every letter of a link counts.",
    "A teaser or copy shows a card of the main post, with the image as its thumbnail. Bluesky has no alt text for a thumbnail.",
    "Videos need an account with a confirmed email address.",
  ],
  setupUrl: "https://bsky.app/settings/app-passwords",
};
